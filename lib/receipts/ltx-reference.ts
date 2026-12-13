import "server-only";
import { isExecutionMemoryMeasurementEvent } from "@/lib/receipts/execution-memory";

import {
  acceptedLtxAdapterSlots,
  acceptedLtxPackage,
  acceptedLtxRevisionId,
  isAcceptedLtxRunModelManifest,
  isAcceptedLtxSourceGraphSha256,
  isAcceptedLtxSourceSha256,
} from "@/lib/receipts/ltx-accepted-packages";
import { assertCompiledModelManifest } from "@/lib/comfy/workflow-adapter-overlay";
import {
  assertPinnedLtxReferenceParity,
  ltxReferenceSheetInputName,
  ltxReferenceSlots,
} from "@/lib/comfy/ltx-reference-lane";
import { ltx25TakeSeconds } from "@/lib/comfy/ltx-timing";
import { LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID } from "@/lib/comfy/ltx25-ingredients-reference-only-package";
import { ltxClipDims } from "@/lib/comfy/comfy-io";
import { LTX_LEAN_DEFAULTS } from "@/lib/comfy/pipeline-controls";
import {
  ltxPackageUsesReferenceSheet,
  type LtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";

import {
  assertTemplateParity,
  stableJsonSha256,
  type GuardedTemplateCompilation,
  type TemplateParityReceipt,
} from "@/lib/comfy/template-parity";
import type { WorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import {
  assertWorkflowModelDependencyVerificationMatchesManifest,
  assertWorkflowModelManifestMatchesGraph,
  parseWorkflowModelDependencyManifest,
  snapshotWorkflowModelDependencyManifest,
  type WorkflowModelDependencyVerification,
} from "@/lib/comfy/workflow-model-dependencies";
import type { WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import { refToPath } from "@/lib/comfy/ffmpeg";
import {
  appendGenerationReceiptEvidence,
  initializeGenerationReceipt,
} from "@/lib/receipts/ledger";
import {
  readGenerationReceipt,
  readGenerationReceiptRunAuthority,
} from "@/lib/receipts/read";
import {
  GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
  type GenerationReceiptMeasurement,
  type JsonValue,
} from "@/lib/receipts/types";
import type { ComfyRef } from "@/lib/projects/types";
import type {
  LtxReferenceJobSnapshot,
} from "@/lib/projects/ltx-reference-snapshot";
import {
  LTX_REFERENCE_SNAPSHOT_VERSION,
  parseLtxReferenceJobSnapshot,
} from "@/lib/projects/ltx-reference-snapshot";
import {
  ltxReferenceExperimentMatchesReceiptBaseline,
  parseDurableLtxReferenceQueueIntentEvidence,
  type LtxReferenceQueueIntentEvidence,
  type ReceiptAuthoritativeLtxReferenceBaseline,
} from "@/lib/projects/run-evidence";
import { LtxReferenceArtifactIntegrityError, assertLtxMsrInputIdentities } from "@/lib/projects/ltx-reference-source-server";
import { badRef } from "@/lib/projects/validate";
import { cockpitDb } from "@/lib/server/sqlite";
import { FILM_SOUNDTRACK_EVENT_KEY } from "@/lib/film/soundtrack-event";
import { FILM_ARRIVAL_EVENT_KEY } from "@/lib/film/arrival-event";

/** New receipts never inherit conclusions from the quarantined telemetry epoch. */
export const GENERATION_EVIDENCE_EPOCH = "generation-receipt-v1:2026-07-13";

export const LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY =
  "measurements:semantic-requested:ltx-v1";
export const LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY =
  "measurements:semantic:ltx-v1";

const LTX_REFERENCE_DURATION_INSTRUMENT = {
  id: "ffmpeg-decoded-video-duration",
  version: "1",
} as const;

export type LtxReferenceExecutedCheckpoint =
  | { state: "pending" }
  | {
      state: "present";
      promptId: string;
      graphSha256: string;
      graph: Record<string, unknown>;
      parity: JsonValue;
    }
  | { state: "failed"; promptId: string; evidence: JsonValue };

export type LtxReferenceOutputCheckpoint =
  | { state: "pending" }
  | { state: "failed"; reason: string; output: ComfyRef | null }
  | {
      state: "present";
      output: ComfyRef;
      sha256: string;
      byteLength: number;
      durationSeconds: number | null;
    };

export interface LtxReferenceSettlementCheckpoint {
  preparedReceipt: TemplateParityReceipt;
  modelManifest: WorkflowModelDependencyManifest | null;
  modelVerification: WorkflowModelDependencyVerification | null;
  acceptedGraph: Record<string, unknown>;
  acceptedGraphSha256: string;
  inputIntegrityFailure: string | null;
  executed: LtxReferenceExecutedCheckpoint;
  output: LtxReferenceOutputCheckpoint;
}

export type LtxReferenceSubmissionReplayCheckpoint =
  | { state: "prepared" }
  | {
      state: "accepted";
      settlement: LtxReferenceSettlementCheckpoint;
    };

export interface LtxReferenceReceiptRunIdentity {
  readonly id: string;
  readonly kind: string;
  readonly projectId: string;
  readonly shotId: string | null;
  readonly stage: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
}

function asJson(value: unknown): JsonValue {
  // This is both validation and the canonical content check used by the ledger.
  stableJsonSha256(value);
  return value as JsonValue;
}

function jsonObject(value: JsonValue | undefined): Record<string, JsonValue> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, JsonValue>)
    : null;
}

function hasExactKeys(
  value: Record<string, JsonValue>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function requiredReceiptText(
  object: Record<string, JsonValue> | null,
  key: string,
  label: string,
): string {
  const value = object?.[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`The LTX settlement receipt has no valid ${label}.`);
  }
  return value;
}

function receiptLtxModelManifest(
  workflowPackage: Record<string, JsonValue>,
): WorkflowModelDependencyManifest | null {
  if (!Object.hasOwn(workflowPackage, "modelManifest")) return null;
  const manifest = snapshotWorkflowModelDependencyManifest(
    workflowPackage.modelManifest,
  );
  /* A pinned manifest, or, on the trained-adapter lane, its composed one in its only accepted shape. */
  if (
    !isAcceptedLtxRunModelManifest(workflowPackage.packageId, manifest)
  ) {
    throw new Error("The LTX receipt cites an unsupported model dependency manifest.");
  }
  return manifest;
}

/** The trained adapter a Run was admitted with (its frozen evidence), or undefined on every other Run. */
function admittedAdapter(snapshot: LtxReferenceJobSnapshot) {
  return snapshot.version === LTX_REFERENCE_SNAPSHOT_VERSION ? snapshot.intent.runEvidence.currentInputs.adapter : undefined;
}

function receiptLtxModelVerification(
  submitted: Record<string, JsonValue>,
  manifest: WorkflowModelDependencyManifest | null,
): WorkflowModelDependencyVerification | null {
  if (!manifest) {
    if (Object.hasOwn(submitted, "modelVerification")) {
      throw new Error("A legacy LTX receipt cannot acquire model verification retroactively.");
    }
    return null;
  }
  if (!Object.hasOwn(submitted, "modelVerification")) {
    throw new Error("The accepted model-bound LTX receipt has no model verification.");
  }
  return assertWorkflowModelDependencyVerificationMatchesManifest(
    submitted.modelVerification,
    manifest,
  );
}

function checkpointRef(value: JsonValue | undefined): ComfyRef | null {
  const locator = jsonObject(value);
  if (
    typeof locator?.filename !== "string"
    || typeof locator.subfolder !== "string"
    || typeof locator.type !== "string"
  ) return null;
  const ref: ComfyRef = {
    filename: locator.filename,
    subfolder: locator.subfolder,
    type: locator.type,
  };
  return badRef(ref) ? null : ref;
}

function inputIntegrityFailureReason(
  receipt: ReturnType<typeof readGenerationReceipt>,
): string | null {
  const inputLink = receipt.links["input-artifact"];
  const inputEvents = receipt.history.filter((event) => event.link === "input-artifact");
  const preparedEvents = inputEvents.filter(
    (event) => event.eventKey === "input-artifact:prepared",
  );
  const failureEvents = inputEvents.filter(
    (event) => event.eventKey.startsWith("input-artifact:integrity-failure:"),
  );
  const unexpectedEvents = inputEvents.filter((event) =>
    event.eventKey !== "initial:input-artifact"
    && event.eventKey !== "input-artifact:prepared"
    && !event.eventKey.startsWith("input-artifact:integrity-failure:"));
  if (
    preparedEvents.length > 1
    || failureEvents.length > 1
    || unexpectedEvents.length > 0
    || failureEvents.some((event) => event.state !== "failed")
  ) {
    throw new Error("The LTX input-artifact receipt contains corrupt terminal history.");
  }
  const failure = failureEvents[0];
  if (!failure) {
    const expectedLatest = preparedEvents[0];
    if (
      expectedLatest
        ? inputLink.state !== "present"
          || inputLink.latestEvent?.eventId !== expectedLatest.eventId
        : inputLink.state !== "not-run"
          || inputLink.latestEvent?.eventKey !== "initial:input-artifact"
    ) {
      throw new Error("The LTX input-artifact receipt was rewritten after preparation.");
    }
    return null;
  }
  if (
    inputLink.state !== "failed"
    || inputLink.latestEvent?.eventId !== failure.eventId
  ) {
    throw new Error("The LTX input-artifact receipt was rewritten after terminal failure.");
  }
  return requiredReceiptText(
    jsonObject(failure.payload),
    "reason",
    "input integrity failure reason",
  );
}

function exactTerminalLinkEvent(
  receipt: ReturnType<typeof readGenerationReceipt>,
  link: "executed-graph" | "output-artifact",
  eventKey: "executed-graph:terminal" | "output-artifact:terminal",
) {
  const initialKey = `initial:${link}`;
  const linkEvents = receipt.history.filter((event) => event.link === link);
  const terminalEvents = linkEvents.filter((event) => event.eventKey === eventKey);
  const unexpectedEvents = linkEvents.filter(
    (event) => event.eventKey !== initialKey && event.eventKey !== eventKey,
  );
  if (terminalEvents.length > 1 || unexpectedEvents.length > 0) {
    throw new Error(`The LTX ${link} receipt contains corrupt terminal history.`);
  }
  const terminal = terminalEvents[0];
  const folded = receipt.links[link];
  if (!terminal) {
    if (
      folded.state !== "not-run"
      || folded.latestEvent?.eventKey !== initialKey
    ) {
      throw new Error(`The LTX ${link} receipt has unrecognized terminal evidence.`);
    }
    return null;
  }
  if (
    (terminal.state !== "present" && terminal.state !== "failed")
    || folded.state !== terminal.state
    || folded.latestEvent?.eventId !== terminal.eventId
  ) {
    throw new Error(`The LTX ${link} receipt was rewritten after terminal evidence.`);
  }
  return terminal;
}

function exactLtxPreparationHistory(
  receipt: ReturnType<typeof readGenerationReceipt>,
): { accepted: boolean } {
  const assertLink = (
    link: "workflow-package" | "declared-bindings" | "submitted-graph",
    expected: readonly {
      eventKey: string;
      state: "present" | "not-run";
      optional?: boolean;
    }[],
  ) => {
    const events = receipt.history.filter((event) => event.link === link);
    const allowed = new Set(expected.map((entry) => entry.eventKey));
    if (events.some((event) => !allowed.has(event.eventKey))) {
      throw new Error(`The LTX ${link} receipt contains contradictory immutable history.`);
    }
    let previousSequence = -1;
    const resolved = new Map<string, (typeof events)[number]>();
    for (const entry of expected) {
      const matches = events.filter((event) => event.eventKey === entry.eventKey);
      if (matches.length > 1 || (!entry.optional && matches.length !== 1)) {
        throw new Error(`The LTX ${link} receipt has no unique ${entry.eventKey} evidence.`);
      }
      const event = matches[0];
      if (!event) continue;
      if (event.state !== entry.state || event.sequence <= previousSequence) {
        throw new Error(`The LTX ${link} receipt has invalid or reordered immutable history.`);
      }
      previousSequence = event.sequence;
      resolved.set(entry.eventKey, event);
    }
    const latest = [...resolved.values()].at(-1);
    const folded = receipt.links[link];
    if (
      !latest
      || folded.state !== latest.state
      || folded.latestEvent?.eventId !== latest.eventId
    ) {
      throw new Error(`The LTX ${link} folded projection disagrees with immutable history.`);
    }
    return resolved;
  };

  assertLink("workflow-package", [
    { eventKey: "initial:workflow-package", state: "not-run" },
    { eventKey: "workflow-package:prepared", state: "present" },
  ]);
  assertLink("declared-bindings", [
    { eventKey: "initial:declared-bindings", state: "not-run" },
    { eventKey: "declared-bindings:prepared", state: "present" },
  ]);
  const submitted = assertLink("submitted-graph", [
    { eventKey: "initial:submitted-graph", state: "not-run" },
    { eventKey: "submitted-graph:candidate-prepared", state: "not-run" },
    { eventKey: "submitted-graph:accepted", state: "present", optional: true },
  ]);
  return { accepted: submitted.has("submitted-graph:accepted") };
}

function receiptMediaProbeDuration(
  receipt: ReturnType<typeof readGenerationReceipt>,
  outputSha256: string,
): number | null {
  /*
   * THE FILM'S SOUNDTRACK MEASUREMENT IS ADDITIVE (Visualize v2, 2026-09-27).
   * `measurements:soundtrack:v1` is appended to a SETTLED clip Run by a CPU
   * runner (lib/film/soundtrack-runner-server.ts): its own track and motion,
   * bound to the same output sha. It takes no part in the probe -> request ->
   * terminal progression below and carries no duration, so it is recognised
   * here and otherwise left alone; before it was, one appended event would
   * have made this checkpoint call every such receipt rewritten.
   * tests/ltx-reference-settlement-replay.test.mjs holds it.
   *
   * `measurements:arrival:v1` (a bridge's arrival map, Visualize v2 #3) is
   * appended by the same runner on the same terms: once, to a settled Run,
   * bound to the same output sha, no duration. Held by the same file.
   */
  const allowed = new Set([
    "initial:measurements",
    "measurements:media-probe",
    LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
    LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
    FILM_SOUNDTRACK_EVENT_KEY,
    FILM_ARRIVAL_EVENT_KEY,
  ]);
  const events = receipt.history.filter((event) => event.link === "measurements");
  // Execution observations are verified and prompt-bound by the receipt reader.
  // They carry no output SHA or media duration and do not advance the probe lifecycle.
  if (events.some((event) => !allowed.has(event.eventKey) && !isExecutionMemoryMeasurementEvent(event))) {
    throw new Error("The LTX measurements receipt contains unrecognized or rewritten evidence.");
  }
  const soundtracks = events.filter((event) => event.eventKey === FILM_SOUNDTRACK_EVENT_KEY);
  if (
    soundtracks.length > 1
    || soundtracks.some((event) => event.state !== "present" || jsonObject(event.payload)?.artifactSha256 !== outputSha256)
  ) {
    throw new Error("The LTX soundtrack measurement conflicts with the receipt-bound output artifact.");
  }
  const arrivals = events.filter((event) => event.eventKey === FILM_ARRIVAL_EVENT_KEY);
  if (
    arrivals.length > 1
    || arrivals.some((event) => event.state !== "present" || jsonObject(event.payload)?.artifactSha256 !== outputSha256)
  ) {
    throw new Error("The LTX arrival measurement conflicts with the receipt-bound output artifact.");
  }
  const exact = (eventKey: string) => events.filter((event) => event.eventKey === eventKey);
  const probes = exact("measurements:media-probe");
  const requests = exact(LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY);
  const terminals = exact(LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY);
  if (probes.length > 1 || requests.length > 1 || terminals.length > 1) {
    throw new Error("The LTX measurements receipt contains duplicate exact evidence.");
  }
  const probe = probes[0];
  if (!probe) {
    if (requests.length > 0 || terminals.length > 0) {
      throw new Error("The LTX semantic measurement history has no media probe authority.");
    }
    return null;
  }
  const probePayload = jsonObject(probe.payload);
  const duration = measuredDuration(probe.payload);
  if (
    probe.state !== "present"
    || probePayload?.artifactSha256 !== outputSha256
    || duration === null
  ) {
    throw new Error("The LTX media probe conflicts with the receipt-bound output artifact.");
  }
  const request = requests[0];
  const terminal = terminals[0];
  if (
    (request && (
      request.state !== "present"
      || request.sequence <= probe.sequence
      || jsonObject(request.payload)?.artifactSha256 !== outputSha256
      || measuredDuration(request.payload) !== duration
    ))
    || (terminal && (
      !request
      || terminal.state !== "present"
      || terminal.sequence <= request.sequence
      || jsonObject(terminal.payload)?.artifactSha256 !== outputSha256
      || measuredDuration(terminal.payload) !== duration
    ))
  ) {
    throw new Error("The LTX semantic measurement progression conflicts with its media probe.");
  }
  const latest = events.reduce((current, event) =>
    event.sequence > current.sequence ? event : current);
  if (
    receipt.links.measurements.state !== latest.state
    || receipt.links.measurements.latestEvent?.eventId !== latest.eventId
  ) {
    throw new Error("The LTX measurements folded projection disagrees with immutable history.");
  }
  return duration;
}

function receiptRunEvidence(
  receipt: ReturnType<typeof readGenerationReceipt>,
  expectedRunId: string,
): { eventId: string; evidence: LtxReferenceQueueIntentEvidence } {
  if (receipt.status !== "available") {
    throw new Error(`Run ${expectedRunId} has no available Generation Receipt.`);
  }
  if (receipt.evidenceEpoch !== GENERATION_EVIDENCE_EPOCH) {
    throw new Error(
      "The LTX baseline receipt does not belong to the current evidence epoch.",
    );
  }
  const run = receipt.run;
  const authority = readGenerationReceiptRunAuthority(expectedRunId);
  const authoritySnapshot = authority?.referenceSnapshot
    ? parseLtxReferenceJobSnapshot(authority.referenceSnapshot, {
        expectedRunId,
      })
    : null;
  if (
    !run
    || !authority
    || run.id !== expectedRunId
    || run.kind !== "render-stage"
    || run.stage !== "clip"
    || run.shotId === null
    || authority.id !== run.id
    || authority.kind !== run.kind
    || authority.projectId !== run.projectId
    || authority.shotId !== run.shotId
    || authority.stage !== run.stage
    || authority.lane !== "ltx-template-reference"
    || !authoritySnapshot
    || authoritySnapshot.version !== LTX_REFERENCE_SNAPSHOT_VERSION
  ) {
    throw new Error(
      "The LTX baseline receipt parent is not the exact LTX render-stage/clip Run.",
    );
  }
  const intent = receipt.links.intent;
  const event = intent.latestEvent;
  const payload = jsonObject(event?.payload);
  if (
    intent.state !== "present"
    || !event
    || event.runId !== expectedRunId
    || event.evidenceEpoch !== GENERATION_EVIDENCE_EPOCH
    || event.eventKey !== "initial:intent"
    || !payload
  ) {
    throw new Error(
      "The LTX Generation Receipt immutable authoritative intent event was rewritten or is unavailable.",
    );
  }
  if (
    !hasExactKeys(payload, [
      "contractVersion",
      "projectId",
      "shotId",
      "stage",
      "lane",
      "engine",
      "runEvidence",
      "admissionContext",
    ])
    || payload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION
    || payload.projectId !== run.projectId
    || payload.shotId !== run.shotId
    || payload.stage !== "clip"
    || payload.lane !== "ltx-template-reference"
    || payload.engine !== "ltx"
    || !jsonObject(payload.admissionContext)
  ) {
    throw new Error(
      "The LTX Generation Receipt intent envelope is not the exact LTX reference contract.",
    );
  }
  const evidence = parseDurableLtxReferenceQueueIntentEvidence(
    payload.runEvidence,
    { expectedCurrentRunId: expectedRunId },
  );
  if (!evidence) {
    throw new Error("The LTX Generation Receipt contains malformed or missing Run evidence.");
  }
  if (
    evidence.currentInputs.run.projectId !== run.projectId
    || evidence.currentInputs.run.shotId !== run.shotId
    || stableJsonSha256(evidence)
      !== stableJsonSha256(authoritySnapshot.intent.runEvidence)
  ) {
    throw new Error(
      "The LTX Generation Receipt Run row snapshot conflicts with its authoritative intent evidence.",
    );
  }
  return { eventId: event.eventId, evidence };
}

/** Resolve one already-verified intent event into Experiment baseline authority. */
export function readLtxReferenceReceiptBaseline(input: {
  runId: string;
  name: string;
}): ReceiptAuthoritativeLtxReferenceBaseline {
  const receipt = readGenerationReceipt(input.runId);
  const resolved = receiptRunEvidence(receipt, input.runId);
  return {
    name: input.name,
    receiptRunId: input.runId,
    receiptEventId: resolved.eventId,
    evidence: resolved.evidence,
  };
}

function assertReceiptIntentMatchesSnapshot(
  receipt: ReturnType<typeof readGenerationReceipt>,
  snapshot: LtxReferenceJobSnapshot,
): void {
  if (snapshot.version !== LTX_REFERENCE_SNAPSHOT_VERSION) {
    const run = receipt.run;
    const authority = run
      ? readGenerationReceiptRunAuthority(run.id)
      : null;
    const authoritySnapshot = authority?.referenceSnapshot
      ? parseLtxReferenceJobSnapshot(authority.referenceSnapshot, {
          expectedRunId: run?.id,
        })
      : null;
    const hasV3Intent = receipt.history.some((event) => {
      const payload = event.link === "intent" ? jsonObject(event.payload) : null;
      return payload !== null && Object.hasOwn(payload, "runEvidence");
    });
    if (
      !run
      || !authority
      || authority.id !== run.id
      || authority.kind !== "render-stage"
      || authority.stage !== "clip"
      || authority.lane !== "ltx-template-reference"
      || authority.projectId !== run.projectId
      || authority.shotId !== run.shotId
      || !authoritySnapshot
      || authoritySnapshot.version !== snapshot.version
      || stableJsonSha256(authoritySnapshot) !== stableJsonSha256(snapshot)
      || hasV3Intent
    ) {
      throw new Error(
        "A legacy LTX snapshot cannot downgrade a v3 receipt or disagree with its Run row.",
      );
    }
    return;
  }
  const expectedRunId = snapshot.intent.runEvidence.currentInputs.run.runId;
  const resolved = receiptRunEvidence(receipt, expectedRunId);
  if (
    stableJsonSha256(resolved.evidence)
    !== stableJsonSha256(snapshot.intent.runEvidence)
  ) {
    throw new Error("The LTX receipt Run evidence conflicts with its durable snapshot.");
  }
  const discipline = resolved.evidence.runDiscipline;
  if (discipline.kind === "experiment" && discipline.baseline !== null) {
    const baseline = readLtxReferenceReceiptBaseline({
      runId: discipline.baseline.receipt.runId,
      name: discipline.baseline.name,
    });
    if (!ltxReferenceExperimentMatchesReceiptBaseline(resolved.evidence, baseline)) {
      throw new Error("The LTX Experiment baseline no longer matches its receipt authority.");
    }
  }
}

/** Fail before queue/settlement when a v3 intent link is missing or conflicts. */
export function assertLtxReferenceReceiptIntentMatchesSnapshot(
  runId: string,
  snapshot: LtxReferenceJobSnapshot,
): void {
  const receipt = readGenerationReceipt(runId);
  if (receipt.status !== "available") {
    throw new Error(`Run ${runId} has no available Generation Receipt.`);
  }
  assertReceiptIntentMatchesSnapshot(receipt, snapshot);
}

/** A recorded frozen-input failure is terminal replay authority, even if bytes reappear. */
export function readLtxReferenceInputIntegrityFailure(runId: string): string | null {
  const receipt = readGenerationReceipt(runId);
  if (receipt.status !== "available") {
    throw new Error(`Run ${runId} has no available Generation Receipt.`);
  }
  return inputIntegrityFailureReason(receipt);
}

/**
 * Reconstruct the terminal settlement authority from append-only receipt
 * events. Runtime job-result mirrors are useful recovery hints, but they never
 * replace these accepted source/binding/graph/artifact facts.
 */
export function readLtxReferenceSettlementCheckpoint(
  runId: string,
  promptId: string,
  expectedSnapshot: LtxReferenceJobSnapshot,
): LtxReferenceSettlementCheckpoint {
  const receipt = readGenerationReceipt(runId);
  if (receipt.status !== "available") {
    throw new Error(`Run ${runId} has no available Generation Receipt.`);
  }
  assertReceiptIntentMatchesSnapshot(receipt, expectedSnapshot);
  const preparationHistory = exactLtxPreparationHistory(receipt);
  if (!preparationHistory.accepted) {
    throw new Error("The accepted LTX settlement receipt has no accepted graph history.");
  }

  const workflowPackageLink = receipt.links["workflow-package"];
  const bindingsLink = receipt.links["declared-bindings"];
  const submittedLink = receipt.links["submitted-graph"];
  if (
    workflowPackageLink.state !== "present"
    || workflowPackageLink.latestEvent?.eventKey !== "workflow-package:prepared"
    || bindingsLink.state !== "present"
    || bindingsLink.latestEvent?.eventKey !== "declared-bindings:prepared"
    || submittedLink.state !== "present"
    || submittedLink.latestEvent?.eventKey !== "submitted-graph:accepted"
  ) {
    throw new Error(
      "The accepted LTX settlement receipt is incomplete or its prepared evidence was rewritten.",
    );
  }
  const workflowPackage = exactReceiptEventPayload(receipt, "workflow-package:prepared");
  const bindings = exactReceiptEventPayload(receipt, "declared-bindings:prepared");
  const submitted = exactReceiptEventPayload(receipt, "submitted-graph:accepted");
  const modelManifest = receiptLtxModelManifest(workflowPackage);
  const modelVerification = receiptLtxModelVerification(
    submitted,
    modelManifest,
  );

  const sourceSha256 = requiredReceiptText(
    workflowPackage,
    "rawSourceSha256",
    "raw source SHA-256",
  );
  if (!isAcceptedLtxSourceSha256(sourceSha256)) {
    throw new Error("The accepted LTX Run does not cite the pinned source revision.");
  }
  const sourceGraphSha256 = requiredReceiptText(
    workflowPackage,
    "sourceGraphSha256",
    "source graph SHA-256",
  );
  if (!isAcceptedLtxSourceGraphSha256(sourceGraphSha256)) {
    throw new Error("The accepted LTX Run does not cite the pinned source graph.");
  }
  const acceptedPromptId = requiredReceiptText(submitted, "promptId", "submitted prompt id");
  if (acceptedPromptId !== promptId) {
    throw new Error("The accepted LTX prompt id differs from the settlement prompt id.");
  }
  const acceptedGraphSha256 = requiredReceiptText(
    submitted,
    "graphSha256",
    "submitted graph SHA-256",
  );
  const acceptedGraphValue = submitted.graph;
  const acceptedGraph = jsonObject(acceptedGraphValue);
  if (!acceptedGraph || stableJsonSha256(acceptedGraph) !== acceptedGraphSha256) {
    throw new Error("The accepted LTX graph does not match its receipt SHA-256.");
  }
  const slotValues = bindings.slots;
  if (!Array.isArray(slotValues)) {
    throw new Error("The accepted LTX receipt has no declared slot bindings.");
  }
  const slots = slotValues.map((value, index) => {
    const slot = jsonObject(value);
    if (
      typeof slot?.name !== "string"
      || !Array.isArray(slot.path)
      || !slot.path.every((part) =>
        typeof part === "string"
        || (typeof part === "number" && Number.isSafeInteger(part)))
      || !Object.hasOwn(slot, "expected")
    ) {
      throw new Error(`The accepted LTX receipt has an invalid declared slot at ${index}.`);
    }
    return {
      name: slot.name,
      path: slot.path as (string | number)[],
      expected: slot.expected,
    };
  });
  const preparedReceipt: TemplateParityReceipt = {
    sourceSha256,
    sourceGraphSha256,
    submittedGraphSha256: acceptedGraphSha256,
    slots,
  };
  assertSettlementPreparationMatchesAdmittedSnapshot({
    receipt,
    snapshot: expectedSnapshot,
    workflowPackage,
    preparedReceipt,
    acceptedGraphSha256,
  });

  const executedEvent = exactTerminalLinkEvent(
    receipt,
    "executed-graph",
    "executed-graph:terminal",
  );
  let executed: LtxReferenceExecutedCheckpoint = { state: "pending" };
  if (executedEvent?.state === "present") {
    const payload = jsonObject(executedEvent.payload);
    const graph = jsonObject(payload?.graph);
    const graphSha256 = requiredReceiptText(payload, "graphSha256", "executed graph SHA-256");
    const executedPromptId = requiredReceiptText(payload, "promptId", "executed prompt id");
    if (
      executedPromptId !== promptId
      || graphSha256 !== acceptedGraphSha256
      || !graph
      || stableJsonSha256(graph) !== graphSha256
    ) {
      throw new Error("The terminal executed graph conflicts with the accepted submitted graph.");
    }
    executed = {
      state: "present",
      promptId: executedPromptId,
      graphSha256,
      graph,
      parity: payload?.parity ?? null,
    };
  } else if (executedEvent?.state === "failed") {
    const payload = jsonObject(executedEvent.payload);
    const executedPromptId = requiredReceiptText(payload, "promptId", "failed prompt id");
    if (executedPromptId !== promptId) {
      throw new Error("The failed executed-graph receipt cites another prompt id.");
    }
    executed = {
      state: "failed",
      promptId: executedPromptId,
      evidence: payload?.evidence ?? null,
    };
  }

  const outputEvent = exactTerminalLinkEvent(
    receipt,
    "output-artifact",
    "output-artifact:terminal",
  );
  let output: LtxReferenceOutputCheckpoint = { state: "pending" };
  if (outputEvent?.state === "present") {
    const payload = jsonObject(outputEvent.payload);
    const locator = checkpointRef(payload?.locator);
    const sha256 = requiredReceiptText(payload, "sha256", "output SHA-256");
    const byteLength = payload?.byteLength;
    if (!locator || typeof byteLength !== "number" || !Number.isSafeInteger(byteLength)) {
      throw new Error("The terminal LTX output receipt has an invalid artifact locator.");
    }
    const durationSeconds = receiptMediaProbeDuration(receipt, sha256);
    output = { state: "present", output: locator, sha256, byteLength, durationSeconds };
  } else if (outputEvent?.state === "failed") {
    const payload = jsonObject(outputEvent.payload);
    output = {
      state: "failed",
      reason: requiredReceiptText(payload, "reason", "output failure reason"),
      output: checkpointRef(payload?.locator),
    };
  }

  return {
    preparedReceipt,
    modelManifest,
    modelVerification,
    acceptedGraph,
    acceptedGraphSha256,
    inputIntegrityFailure: inputIntegrityFailureReason(receipt),
    executed,
    output,
  };
}

/**
 * Distinguish the one valid pre-submission receipt state from an accepted
 * crash replay. Every other state is corruption and must fail before accepted
 * evidence or mutable job progress is written.
 */
export function readLtxReferenceSubmissionReplayCheckpoint(
  runId: string,
  promptId: string,
  expectedSnapshot: LtxReferenceJobSnapshot,
): LtxReferenceSubmissionReplayCheckpoint {
  const receipt = readGenerationReceipt(runId);
  if (receipt.status !== "available") {
    throw new Error(`Run ${runId} has no available Generation Receipt.`);
  }
  assertReceiptIntentMatchesSnapshot(receipt, expectedSnapshot);
  const preparationHistory = exactLtxPreparationHistory(receipt);

  const intent = receipt.links.intent;
  const workflowPackage = receipt.links["workflow-package"];
  const bindings = receipt.links["declared-bindings"];
  const submitted = receipt.links["submitted-graph"];
  if (
    intent.latestEvent?.eventKey !== "initial:intent"
    || workflowPackage.state !== "present"
    || workflowPackage.latestEvent?.eventKey !== "workflow-package:prepared"
    || bindings.state !== "present"
    || bindings.latestEvent?.eventKey !== "declared-bindings:prepared"
  ) {
    throw new Error(
      "The LTX receipt immutable intent or preparation evidence was rewritten or is incomplete.",
    );
  }

  const workflowPayload = jsonObject(workflowPackage.latestEvent.payload);
  if (!workflowPayload) {
    throw new Error("The prepared LTX receipt has no Workflow Package payload.");
  }
  receiptLtxModelManifest(workflowPayload);
  const sourceSha256 = requiredReceiptText(
    workflowPayload,
    "rawSourceSha256",
    "raw source SHA-256",
  );
  if (!isAcceptedLtxSourceSha256(sourceSha256)) {
    throw new Error("The accepted LTX Run does not cite the pinned source revision.");
  }
  if (
    !isAcceptedLtxSourceGraphSha256(
      requiredReceiptText(workflowPayload, "sourceGraphSha256", "source graph SHA-256"),
    )
  ) {
    throw new Error("The accepted LTX Run does not cite the pinned source graph.");
  }
  const bindingPayload = jsonObject(bindings.latestEvent.payload);
  if (!Array.isArray(bindingPayload?.slots)) {
    throw new Error("The prepared LTX receipt has no declared slot bindings.");
  }

  if (preparationHistory.accepted) {
    if (submitted.state !== "present") {
      throw new Error("The accepted LTX submitted-graph projection is unavailable.");
    }
    if (submitted.latestEvent?.eventKey !== "submitted-graph:accepted") {
      throw new Error("The accepted LTX submitted-graph evidence was rewritten.");
    }
    return {
      state: "accepted",
      settlement: readLtxReferenceSettlementCheckpoint(
        runId,
        promptId,
        expectedSnapshot,
      ),
    };
  }

  const inputArtifact = receipt.links["input-artifact"];
  const downstream = [
    receipt.links["executed-graph"],
    receipt.links["output-artifact"],
    receipt.links.measurements,
    receipt.links["human-verdict"],
  ];
  if (
    submitted.state !== "not-run"
    || submitted.latestEvent?.eventKey !== "submitted-graph:candidate-prepared"
    || inputArtifact.state !== "present"
    || inputArtifact.latestEvent?.eventKey !== "input-artifact:prepared"
    || downstream.some((link) =>
      link.state !== "not-run"
      || link.latestEvent?.eventKey !== `initial:${link.link}`)
  ) {
    throw new Error(
      "The LTX receipt is neither the exact prepared state nor an accepted submission.",
    );
  }

  const candidatePayload = jsonObject(submitted.latestEvent.payload);
  const candidateGraph = jsonObject(candidatePayload?.candidateGraph);
  const candidateGraphSha256 = requiredReceiptText(
    candidatePayload,
    "candidateGraphSha256",
    "candidate graph SHA-256",
  );
  if (
    !candidateGraph
    || stableJsonSha256(candidateGraph) !== candidateGraphSha256
  ) {
    throw new Error("The prepared LTX candidate graph conflicts with its receipt SHA-256.");
  }
  return { state: "prepared" };
}

/** Observation time varies on crash replay; the event already has recordedAt. */
function durableParityEvidence(value: unknown): JsonValue {
  const evidence = asJson(value);
  if (evidence === null || typeof evidence !== "object" || Array.isArray(evidence)) {
    return evidence;
  }
  const durable = { ...evidence };
  delete durable.checkedAt;
  return durable;
}

function artifactLocator(ref: ComfyRef): JsonValue {
  return {
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: ref.type,
  };
}

function referenceImageLocator(ref: ComfyRef): string {
  return ref.subfolder ? `${ref.subfolder}/${ref.filename}` : ref.filename;
}

/**
 * The bindings this Run's package is expected to declare.
 *
 * MUST be resolved for the SAME package the graph was compiled against. This
 * function used to call ltxI2vReferenceSlots unconditionally, so once the guarded
 * lane became package-aware a 2.5 compilation (slots at 1007/1000/1025/1001) was
 * compared against 2.3-shaped expectations (2483/2004/4832/4852). The hashes
 * could never match, and every 2.5 render died with "declared bindings conflict
 * with admitted intent" — an error that sounds like tampering but was really this
 * mismatch.
 */
function expectedReferenceSlots(
  packageId: LtxPackageId,
  snapshot: LtxReferenceJobSnapshot,
): TemplateParityReceipt["slots"] {
  return ltxReferenceSlots(
    {
      // What the graph receives, which on a sheet lane is the composed two-part
      // prompt rather than the authored one. Frozen in the snapshot at admission
      // precisely so this reconstruction never has to read a mutable descriptor.
      prompt: snapshot.composedPrompt ?? snapshot.rawPrompt,
      negativePrompt: snapshot.negativePrompt ?? "",
      ...(packageId === LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID
        ? { referenceSheetName: referenceImageLocator(snapshot.frozenKeyframe) }
        : { referenceImageName: referenceImageLocator(snapshot.frozenKeyframe) }),
      /*
       * THE CLOSING FRAME, reconstructed from the SAME frozen snapshot the
       * compiler bound from, with the SAME locator helper (#172).
       *
       * This receipt derives every value independently and then demands the two
       * sides agree — which is the whole point of it, and which is why the
       * bridge's first live run failed here with the admission logging a clean
       * "this take will end on ..." moments earlier: the graph carried an
       * endImage the receipt did not know to expect.
       */
      ...(snapshot.frozenEndKeyframe
        ? { endImageName: referenceImageLocator(snapshot.frozenEndKeyframe) }
        : {}),
      /*
       * THE SONG SLICE, reconstructed from the SAME frozen snapshot the
       * compiler bound from, with the SAME locator helper — and for the reason
       * the comment above records from the bridge's first live run: a graph
       * carrying an input this reconstruction does not know to expect fails
       * AFTER the POST, where the worker parks the Run and a successor
       * re-claims it every thirty seconds.
       */
      ...(snapshot.audioSlice
        ? {
          audioReferenceName: referenceImageLocator(snapshot.audioSlice.frozenSong),
          audioStartSeconds: snapshot.audioSlice.startSeconds,
        }
        : {}),
      // Reconstructed, never trusted from the compilation — same helper the
      // compiler uses, so both sides derive the same Run-owned filename.
      ...(ltxPackageUsesReferenceSheet(packageId) && packageId !== LTX25_INGREDIENTS_REFERENCE_ONLY_PACKAGE_ID
        ? { referenceSheetName: ltxReferenceSheetInputName(snapshot.outputPrefix) }
        : {}),
      /*
       * Read from the FROZEN snapshot rather than recomputed, because these
       * names carry each artifact's own file extension and the descriptors they
       * come from are mutable. Same rule as `composedPrompt`: what the Run was
       * admitted with, never live project state.
       */
      ...(snapshot.msrReferenceNames?.length
        ? { msrReferenceNames: snapshot.msrReferenceNames }
        : {}),
      /*
       * THE TRAINED ADAPTER, reconstructed from the SAME frozen evidence the compiler bound from (#181 Phase 9), so a
       * graph carrying a different adapter or strength than the Run was admitted with conflicts here, before the POST.
       */
      ...(admittedAdapter(snapshot)
        ? { adapterLoraName: admittedAdapter(snapshot)!.loraName, adapterStrength: admittedAdapter(snapshot)!.strength }
        : {}),
      seed: snapshot.seed,
      outputPrefix: snapshot.outputPrefix,
    },
    // Must mirror render-stage-server's referenceTiming EXACTLY. Both sides derive
    // from the admitted snapshot and apply the same clamp, so the expectation is
    // reconstructed from admitted intent rather than trusted from the compilation.
    {
        // Must mirror render-stage-server EXACTLY, including the canvas->budget
        // scaling. Both sides derive from the admitted snapshot so the expectation
        // is reconstructed from intent rather than trusted from the compilation.
        // The budget the Run was ADMITTED with, never live project state: a
        // producer changing the project setting mid-flight must not make this
        // expectation disagree with what the render actually used.
        ...ltxClipDims(
          snapshot.timeline.width,
          snapshot.timeline.height,
          snapshot.timeline.targetPixels ?? LTX_LEAN_DEFAULTS.targetPixels,
        ),
        fps: snapshot.timeline.fps,
        durationSeconds: ltx25TakeSeconds(snapshot.timeline.requestedDurationSeconds),
    },
    snapshot.craft ?? {},
    // The package was already a parameter here and was never passed down, so a
    // 2.5-Ingredients compilation was reconstructed against the sovereign i2v
    // slot set — which is exactly "declared bindings conflict with admitted
    // intent", thrown after the POST.
    packageId,
  );
}

/** The package a Run was admitted against, refusing anything unregistered. */
function runPackageId(manifestId: unknown): LtxPackageId {
  const accepted = acceptedLtxPackage(manifestId);
  if (!accepted) {
    throw new Error(`The guarded LTX lane does not accept package "${String(manifestId)}".`);
  }
  return accepted.packageId as LtxPackageId;
}

function sameArtifactLocator(left: ComfyRef, right: ComfyRef): boolean {
  return left.filename === right.filename
    && left.subfolder === right.subfolder
    && left.type === right.type;
}

function assertPreparationMatchesAdmittedSnapshot(input: {
  runId: string;
  snapshot: LtxReferenceJobSnapshot;
  source: WorkflowCatalogSource;
  compilation: GuardedTemplateCompilation<Record<string, unknown>>;
  inputImage: ComfyRef;
}): void {
  const { snapshot } = input;
  if (!sameArtifactLocator(input.inputImage, snapshot.frozenKeyframe)) {
    throw new Error("The LTX preparation input locator conflicts with admitted intent.");
  }
  const expectedSlots = expectedReferenceSlots(runPackageId(input.source.manifest.id), snapshot);
  if (stableJsonSha256(input.compilation.receipt.slots) !== stableJsonSha256(expectedSlots)) {
    throw new Error("The LTX preparation declared bindings conflict with admitted intent.");
  }
  if (snapshot.version !== LTX_REFERENCE_SNAPSHOT_VERSION) {
    const receipt = readGenerationReceipt(input.runId);
    const hasV3Intent = receipt.history.some((event) => {
      const payload = event.link === "intent" ? jsonObject(event.payload) : null;
      return payload !== null && Object.hasOwn(payload, "runEvidence");
    });
    if (hasV3Intent) {
      throw new Error(
        "A v3 LTX receipt cannot be prepared through a legacy snapshot downgrade.",
      );
    }
    return;
  }

  const evidence = snapshot.intent.runEvidence;
  const run = evidence.currentInputs.run;
  const workflowPackage = evidence.currentInputs.workflowPackage;
  const revisionId = `${input.source.manifest.id}@sha256:${input.source.rawSha256}`;
  if (
    input.runId !== run.runId
    || workflowPackage.artifactId !== input.source.manifest.id
    || workflowPackage.revisionId !== revisionId
    || evidence.recipeIdentity.workflowPackageRevisionId !== revisionId
  ) {
    throw new Error("The LTX preparation Recipe conflicts with admitted intent.");
  }
  assertLtxReferenceReceiptIntentMatchesSnapshot(input.runId, snapshot);
}

function exactReceiptEventPayload(
  receipt: ReturnType<typeof readGenerationReceipt>,
  eventKey: string,
): Record<string, JsonValue> {
  const events = receipt.history.filter((event) => event.eventKey === eventKey);
  const payload = events.length === 1 ? jsonObject(events[0]?.payload) : null;
  if (!payload) {
    throw new Error(`The LTX settlement receipt has no unique ${eventKey} evidence.`);
  }
  return payload;
}

function assertSettlementPreparationMatchesAdmittedSnapshot(input: {
  receipt: ReturnType<typeof readGenerationReceipt>;
  snapshot: LtxReferenceJobSnapshot;
  workflowPackage: Record<string, JsonValue>;
  preparedReceipt: TemplateParityReceipt;
  acceptedGraphSha256: string;
}): void {
  // Accept any REGISTERED LTX package, but hold each to its OWN pinned identity:
  // widening which packages may run must not weaken what each has to prove.
  const accepted = acceptedLtxPackage(input.workflowPackage.packageId);
  const expectedRevision = accepted ? acceptedLtxRevisionId(accepted) : null;
  if (
    !accepted
    || input.workflowPackage.revisionId !== expectedRevision
    || input.workflowPackage.rawSourceSha256 !== accepted.rawSourceSha256
    || input.workflowPackage.sourceGraphSha256 !== accepted.sourceGraphSha256
  ) {
    throw new Error("The LTX settlement Recipe conflicts with admitted intent.");
  }
  if (
    stableJsonSha256(input.preparedReceipt.slots)
    !== stableJsonSha256(expectedReferenceSlots(runPackageId(input.workflowPackage.packageId), input.snapshot))
  ) {
    throw new Error("The LTX settlement declared bindings conflict with admitted intent.");
  }

  const candidate = exactReceiptEventPayload(
    input.receipt,
    "submitted-graph:candidate-prepared",
  );
  const candidateGraph = jsonObject(candidate.candidateGraph);
  if (
    typeof candidate.candidateGraphSha256 !== "string"
    || !candidateGraph
    || stableJsonSha256(candidateGraph) !== candidate.candidateGraphSha256
    || candidate.candidateGraphSha256 !== input.acceptedGraphSha256
  ) {
    throw new Error("The accepted LTX graph conflicts with its prepared candidate evidence.");
  }
  // Reuse the SAME slot list the bindings check above compared against, so the
  // pinned-source reconstruction can never disagree with the declared bindings.
  // This used to call a 2.3-only helper that reached into node ids 2483/2004/
  // 4832/4852 by hand; on a 2.5 graph it threw, and because that throw lands
  // after the POST, the worker parked the run and spun forever.
  // The package MUST be passed. Without it this reconstructs against the
  // sovereign i2v pinned graph and slot literals, which an Ingredients graph can
  // never satisfy — and because the throw lands after the ComfyUI POST, the
  // worker parks the Run and a successor re-claims it every 30s forever. That is
  // the documented failure this lane already suffered once; observed again at
  // attempts=16 when this call site was left two-argument.
  const parityPackageId = runPackageId(input.workflowPackage.packageId);
  assertPinnedLtxReferenceParity(
    candidateGraph,
    expectedReferenceSlots(parityPackageId, input.snapshot),
    parityPackageId,
  );

  const artifact = exactReceiptEventPayload(input.receipt, "input-artifact:prepared");
  const locator = checkpointRef(artifact.locator);
  const expectedIdentity = input.snapshot.sourceKeyframeIdentity;
  if (
    artifact.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION
    || artifact.mediaKind !== "image"
    || artifact.artifactId !== `sha256:${expectedIdentity.sha256}`
    || artifact.sha256 !== expectedIdentity.sha256
    || artifact.byteLength !== expectedIdentity.byteLength
    || !locator
    || !sameArtifactLocator(locator, input.snapshot.frozenKeyframe)
  ) {
    throw new Error("The LTX settlement input artifact conflicts with admitted intent.");
  }
  if (input.snapshot.sourceAuthority?.kind === "shot-reference-sheet"
    && (artifact.role !== "reference-sheet" || Object.hasOwn(artifact, "referenceSheet"))) {
    throw new Error("The LTX settlement reference-sheet role conflicts with admitted intent.");
  }
  if (Object.hasOwn(artifact, "msrInputs") !== (input.snapshot.msrInputs !== undefined)
    || (input.snapshot.msrInputs !== undefined
      && stableJsonSha256(artifact.msrInputs) !== stableJsonSha256(input.snapshot.msrInputs))) {
    throw new Error("The LTX settlement MSR subject inputs conflict with admitted intent.");
  }

  if (input.snapshot.version === LTX_REFERENCE_SNAPSHOT_VERSION) {
    const evidence = input.snapshot.intent.runEvidence;
    if (
      evidence.currentInputs.workflowPackage.artifactId !== accepted.packageId
      || evidence.currentInputs.workflowPackage.revisionId !== expectedRevision
      || evidence.recipeIdentity.workflowPackageRevisionId !== expectedRevision
    ) {
      throw new Error("The LTX settlement workflow package conflicts with admitted Run evidence.");
    }
  }
}

async function artifactIdentity(ref: ComfyRef): Promise<{
  sha256: string;
  byteLength: number;
  locator: JsonValue;
}> {
  const file = refToPath(ref);
  const before = await fs.stat(file);
  if (!before.isFile()) throw new Error(`Artifact is not a regular file: ${file}`);

  const digest = createHash("sha256");
  for await (const chunk of createReadStream(file)) digest.update(chunk);

  const after = await fs.stat(file);
  if (
    before.size !== after.size
    || before.mtimeMs !== after.mtimeMs
    || before.ino !== after.ino
  ) {
    throw new Error(`Artifact changed while its receipt identity was being computed: ${file}`);
  }
  return {
    sha256: digest.digest("hex"),
    byteLength: after.size,
    locator: artifactLocator(ref),
  };
}

export function startLtxReferenceGenerationReceipt(input: {
  job: LtxReferenceReceiptRunIdentity;
}): void {
  const { job } = input;
  const row = cockpitDb()
    .prepare(
      `SELECT kind, job_class, status, project_id, shot_id, stage, payload_json
       FROM cockpit_jobs WHERE id = ?`,
    )
    .get(job.id) as {
      kind?: string;
      job_class?: string;
      status?: string;
      project_id?: string;
      shot_id?: string | null;
      stage?: string | null;
      payload_json?: string;
    } | undefined;
  let persistedPayload: Record<string, unknown> | null = null;
  try {
    const parsed = row?.payload_json ? JSON.parse(row.payload_json) : null;
    persistedPayload = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
  } catch {
    persistedPayload = null;
  }
  if (
    !row
    || row.kind !== "render-stage"
    || row.job_class !== "gpu"
    || row.status !== "admitting"
    || row.project_id !== job.projectId
    || row.shot_id !== job.shotId
    || row.stage !== "clip"
    || job.kind !== row.kind
    || job.stage !== row.stage
    || !persistedPayload
    || stableJsonSha256(job.payload) !== stableJsonSha256(persistedPayload)
  ) {
    throw new Error("The LTX receipt initializer does not match its persisted admitting Run.");
  }
  const snapshot = parseLtxReferenceJobSnapshot(persistedPayload.referenceSnapshot, {
    expectedRunId: job.id,
  });
  if (!snapshot || snapshot.version !== LTX_REFERENCE_SNAPSHOT_VERSION) {
    throw new Error("The LTX receipt requires the exact v3 snapshot persisted on its Run.");
  }
  const run = snapshot.intent.runEvidence.currentInputs.run;
  if (
    job.kind !== "render-stage"
    || job.stage !== "clip"
    || persistedPayload.lane !== "ltx-template-reference"
    || persistedPayload.sourceSeed !== snapshot.seed
    || job.shotId === null
    || run.runId !== job.id
    || run.projectId !== job.projectId
    || run.shotId !== job.shotId
  ) {
    throw new Error("The LTX receipt Run identity conflicts with its v3 snapshot.");
  }
  const discipline = snapshot.intent.runEvidence.runDiscipline;
  if (discipline.kind === "experiment" && discipline.baseline !== null) {
    const baseline = readLtxReferenceReceiptBaseline({
      runId: discipline.baseline.receipt.runId,
      name: discipline.baseline.name,
    });
    if (!ltxReferenceExperimentMatchesReceiptBaseline(
      snapshot.intent.runEvidence,
      baseline,
    )) {
      throw new Error(
        "The LTX Experiment baseline changed before atomic Run admission.",
      );
    }
  }
  initializeGenerationReceipt({
    runId: job.id,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    evidence: {
      intent: {
        state: "present",
        payload: {
          contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
          projectId: job.projectId,
          shotId: job.shotId,
          stage: "clip",
          lane: "ltx-template-reference",
          engine: "ltx",
          runEvidence: asJson(snapshot.intent.runEvidence),
          admissionContext: {
            method: snapshot.method,
            motionEngine: snapshot.motionEngine ?? null,
            preservedShotState: asJson(snapshot.admissionState),
            /*
             * WHERE THE START FRAME CAME FROM. Added 2026-08-21.
             *
             * `selectedLocator` below names the file, but the frozen artifact is
             * renamed uniformly to `ltx_reference_<runId>`, so the filename alone
             * cannot tell a reader whether this Run opened on a keyframe the
             * producer generated or on the previous shot's final frame. For a
             * `continue-from-last-frame` shot those are different provenance
             * with the same shape, and the difference changes what the identity
             * anchor is even measuring.
             *
             * `kind: "previous-final-frame"` also carries the predecessor's shot
             * id and its clip, so the seam is reconstructible from the receipt
             * alone. Safe to add: the intent parser runs `hasExactKeys` on the
             * OUTER payload and only `jsonObject(payload.admissionContext)` on
             * this object, so no stored event re-hashes.
             */
            ...(snapshot.sourceAuthority?.kind === "shot-reference-sheet"
              ? { referenceSourceAuthority: asJson(snapshot.sourceAuthority) }
              : { startFrameAuthority: asJson(snapshot.sourceAuthority ?? { kind: "shot-keyframe" }) }),
            selectedLocator: {
              filename: snapshot.sourceKeyframe.filename,
              subfolder: snapshot.sourceKeyframe.subfolder,
              type: snapshot.sourceKeyframe.type,
            },
            cockpitTimelineMetadata: {
              width: snapshot.timeline.width,
              height: snapshot.timeline.height,
              fps: snapshot.timeline.fps,
              requestedDurationSeconds: snapshot.timeline.requestedDurationSeconds,
              submittedAsWorkflowSlots: false,
            },
          },
        },
      },
      "workflow-package": { state: "not-run" },
      "declared-bindings": { state: "not-run" },
      "input-artifact": { state: "not-run" },
    },
  });
}

/** Preserve a frozen-input integrity failure as append-only receipt evidence. */
export function recordLtxReferenceInputIntegrityFailure(input: {
  runId: string;
  error: LtxReferenceArtifactIntegrityError;
}): void {
  const evidence = asJson({
    locator: artifactLocator(input.error.ref),
    expected: input.error.expected,
    observed: input.error.observed,
    observation: input.error.observed ? "identity-mismatch" : "unavailable",
  });
  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: `input-artifact:integrity-failure:${stableJsonSha256(evidence)}`,
    link: "input-artifact",
    state: "failed",
    payload: {
      reason: "The frozen LTX input failed its enqueue-time identity check.",
      evidence,
    },
  });
}

/**
 * Record the Recipe before model residency or queue submission. Every event key
 * is semantic and stable, so a crash replay is a no-op while changed evidence
 * under the same Run is rejected as an idempotency conflict.
 */
export async function recordLtxReferencePreparation(input: {
  runId: string;
  snapshot: LtxReferenceJobSnapshot;
  source: WorkflowCatalogSource;
  compilation: GuardedTemplateCompilation<Record<string, unknown>>;
  inputImage: ComfyRef;
  /**
   * The Run's composed model manifest, on the trained-adapter lane only (#181 Phase 9): the package's pinned rows plus
   * the admitted adapter's row (`composeShotAdapterModelManifest`). Required there, refused everywhere else, where the
   * receipt records the package's own pinned manifest exactly as before.
   */
  runModelManifest?: WorkflowModelDependencyManifest;
  /**
   * The composed reference sheet this Run conditioned on, for packages that bind one.
   *
   * Recorded because the sheet is a REAL Run input whose bytes were previously
   * evidenced nowhere: `ltxReferenceSheetInputName` is deterministic, so every
   * Ingredients Run overwrote the previous run's sheet at the same path, and no
   * receipt could answer "which panels did that take actually use?". The panels are
   * recorded beside the digest for the same reason — a sheet is a DERIVED artifact,
   * and its inputs are what make it reconstructible.
   *
   * Absent for packages that bind no sheet, and absent on every Run recorded before
   * this field existed. Absence therefore means NOT RECORDED, never "no sheet".
   */
  referenceSheet?: {
    readonly sha256: string;
    readonly byteLength: number;
    readonly locator: string;
    /**
     * Each panel by BYTES, not just by name. A library panel replaced after a Run
     * still resolves by its locator while being different bytes, so names alone
     * would describe a sheet that can no longer be rebuilt.
     */
    readonly panels: readonly {
      readonly ref: ComfyRef;
      readonly sha256: string;
      readonly byteLength: number;
    }[];
  };
}): Promise<void> {
  if (input.snapshot.sourceAuthority?.kind === "shot-reference-sheet" && input.referenceSheet !== undefined) {
    throw new Error("Reference-only Ingredients binds its frozen sheet as the primary input, not a separately composed sheet.");
  }
  if (
    acceptedLtxPackage(input.source.manifest.id) === null
    || input.source.manifest.operationalStatus !== "sovereign"
    || input.source.manifest.artifactRole !== "execution"
    || input.source.format !== "api"
  ) {
    throw new Error("The guarded LTX receipt requires a registered sovereign LTX API package.");
  }
  if (
    input.source.rawSha256 !== input.compilation.receipt.sourceSha256
    || input.source.structuralSha256 !== input.compilation.receipt.sourceGraphSha256
    || stableJsonSha256(input.compilation.workflow)
      !== input.compilation.receipt.submittedGraphSha256
  ) {
    throw new Error("The guarded LTX Recipe hashes disagree before receipt persistence.");
  }
  assertPreparationMatchesAdmittedSnapshot(input);
  assertTemplateParity(
    input.source.parsed,
    input.compilation.workflow,
    expectedReferenceSlots(runPackageId(input.source.manifest.id), input.snapshot),
  );
  if (!input.source.modelManifest) {
    throw new Error("The sovereign LTX package has no exact model dependency manifest.");
  }
  if (
    input.source.parsed === null
    || typeof input.source.parsed !== "object"
    || Array.isArray(input.source.parsed)
  ) {
    throw new Error("The sovereign LTX API package source graph is not an object.");
  }
  /*
   * THE RUN'S MANIFEST. Every package but the trained-adapter lane: its own pinned manifest against its source graph,
   * exactly as before. The adapter lane: the composed manifest, checked against the source graph without the adapter
   * node and the compiled graph with it (the overlay's own check), and its adapter row naming exactly the bytes the
   * Run was admitted with.
   */
  const adapterSlots = acceptedLtxAdapterSlots(input.source.manifest.id);
  const adapter = admittedAdapter(input.snapshot);
  let modelManifest: WorkflowModelDependencyManifest;
  if (adapterSlots.length > 0) {
    if (!input.runModelManifest || !adapter) {
      throw new Error("The trained-adapter lane's receipt needs the Run's composed model manifest and its admitted adapter.");
    }
    modelManifest = assertCompiledModelManifest(input.runModelManifest, {
      sourceWorkflow: input.source.parsed as Record<string, unknown>,
      workflow: input.compilation.workflow,
      adapterSlots,
    });
    const row = modelManifest.artifacts.find((artifact) => artifact.uses.some((use) => adapterSlots.some((slot) => slot.nodeId === use.nodeId)));
    if (!row || row.sha256 !== adapter.sha256 || row.byteLength !== adapter.byteLength || row.locator !== `loras/${adapter.loraName}`) {
      throw new Error("The Run's adapter manifest row conflicts with the adapter it was admitted with.");
    }
  } else {
    if (input.runModelManifest !== undefined || adapter) {
      throw new Error("Only the trained-adapter lane composes a Run model manifest or carries an adapter.");
    }
    modelManifest = assertWorkflowModelManifestMatchesGraph(
      input.source.modelManifest,
      input.source.parsed as Record<string, unknown>,
    );
  }
  if (
    !isAcceptedLtxRunModelManifest(input.source.manifest.id, modelManifest)
  ) {
    throw new Error("The sovereign LTX package model manifest is not the pinned reference manifest.");
  }
  let image: Awaited<ReturnType<typeof artifactIdentity>>;
  try {
    image = await artifactIdentity(input.inputImage);
  } catch (error) {
    throw new LtxReferenceArtifactIntegrityError({
      message: "The promoted LTX input could not be read and verified against its enqueue-time identity. Queue a fresh Run.",
      expected: input.snapshot.sourceKeyframeIdentity,
      observed: null,
      ref: input.inputImage,
      cause: error,
    });
  }
  if (
    image.sha256 !== input.snapshot.sourceKeyframeIdentity.sha256
    || image.byteLength !== input.snapshot.sourceKeyframeIdentity.byteLength
  ) {
    throw new LtxReferenceArtifactIntegrityError({
      message: "The promoted LTX input bytes differ from the enqueue-time source image identity. Queue a fresh Run.",
      expected: input.snapshot.sourceKeyframeIdentity,
      observed: { sha256: image.sha256, byteLength: image.byteLength },
      ref: input.inputImage,
    });
  }
  await assertLtxMsrInputIdentities(input.snapshot);
  const revisionId = `${input.source.manifest.id}@sha256:${input.source.rawSha256}`;

  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "workflow-package:prepared",
    link: "workflow-package",
    state: "present",
    payload: asJson({
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      packageId: input.source.manifest.id,
      revisionId,
      rawSourceSha256: input.source.rawSha256,
      sourceGraphSha256: input.source.structuralSha256,
      format: input.source.format,
      operationalStatus: input.source.manifest.operationalStatus,
      artifactRole: input.source.manifest.artifactRole,
      provenanceClass: input.source.manifest.provenanceClass,
      sourceProvenance: input.source.manifest.sourceProvenance,
      modelManifest,
    }),
  });
  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "declared-bindings:prepared",
    link: "declared-bindings",
    state: "present",
    payload: asJson({
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      slots: input.compilation.receipt.slots,
    }),
  });
  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "submitted-graph:candidate-prepared",
    link: "submitted-graph",
    state: "not-run",
    payload: asJson({
      reason: "Candidate graph compiled, but ComfyUI has not accepted /prompt.",
      candidateGraphSha256: input.compilation.receipt.submittedGraphSha256,
      candidateGraph: input.compilation.workflow,
    }),
  });
  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "input-artifact:prepared",
    link: "input-artifact",
    state: "present",
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      artifactId: `sha256:${image.sha256}`,
      sha256: image.sha256,
      byteLength: image.byteLength,
      mediaKind: "image",
      locator: image.locator,
      ...(input.snapshot.sourceAuthority?.kind === "shot-reference-sheet" ? { role: "reference-sheet" } : {}),
      // Keep the existing single input-artifact event boundary. The nested v1
      // contract identifies the two ordered subject inputs independently of the
      // opening image; settlement compares it with the Run's admitted authority.
      ...(input.snapshot.msrInputs ? { msrInputs: asJson(input.snapshot.msrInputs) } : {}),
      /**
       * The SECOND input, carried on this event rather than its own.
       *
       * A sibling event under `input-artifact` would be the cleaner model, and the
       * v2 artifact contract already has the binding shape for it — but
       * `inputIntegrityFailureReason` THROWS on any unrecognised event key under
       * this link, and a later checkpoint requires `latestEvent` to be exactly
       * `input-artifact:prepared`. Both guards exist to catch corrupt terminal
       * history, so this widens neither. The v1 artifact validator requires its
       * own fields and ignores extras, so this is additive at the contract level.
       *
       * `artifactId`/`sha256` above still identify THE start frame; this field is
       * explicitly named and cannot be mistaken for it.
       */
      ...(input.referenceSheet
        ? {
          referenceSheet: {
            artifactId: `sha256:${input.referenceSheet.sha256}`,
            sha256: input.referenceSheet.sha256,
            byteLength: input.referenceSheet.byteLength,
            mediaKind: "image",
            locator: { filename: input.referenceSheet.locator, subfolder: "", type: "input" },
            panels: input.referenceSheet.panels.map((panel) => ({
              artifactId: `sha256:${panel.sha256}`,
              sha256: panel.sha256,
              byteLength: panel.byteLength,
              locator: { ...panel.ref },
            })),
          },
        }
        : {}),
    },
  });
}

/** Promote the durable candidate to submitted evidence only after `/prompt` accepts it. */
export function recordLtxReferenceSubmittedGraph(input: {
  runId: string;
  promptId: string;
  workflow: unknown;
  modelVerification?: WorkflowModelDependencyVerification;
}): void {
  if (!input.promptId.trim()) {
    throw new Error("An accepted LTX submitted graph requires a prompt id.");
  }
  const graphSha256 = stableJsonSha256(input.workflow);
  const receipt = readGenerationReceipt(input.runId);
  if (receipt.status !== "available") {
    throw new Error(`Run ${input.runId} has no available Generation Receipt.`);
  }
  const submitted = receipt.links["submitted-graph"];
  const payload = submitted.latestEvent?.payload;
  const payloadObject =
    payload !== null && typeof payload === "object" && !Array.isArray(payload)
      ? payload
      : null;
  const preparedHash =
    submitted.state === "present"
      ? payloadObject?.graphSha256
      : payloadObject?.candidateGraphSha256;
  const preparedGraph =
    submitted.state === "present"
      ? payloadObject?.graph
      : payloadObject?.candidateGraph;
  if (
    (submitted.state !== "not-run" && submitted.state !== "present")
    || preparedHash !== graphSha256
    || stableJsonSha256(preparedGraph) !== graphSha256
  ) {
    throw new Error(
      "The accepted LTX graph does not match the exact candidate prepared for this Run.",
    );
  }
  const workflowPackage = exactReceiptEventPayload(
    receipt,
    "workflow-package:prepared",
  );
  const hasModelManifest = Object.hasOwn(workflowPackage, "modelManifest");
  const modelManifest = hasModelManifest
    ? snapshotWorkflowModelDependencyManifest(workflowPackage.modelManifest)
    : null;
  let modelVerification: WorkflowModelDependencyVerification | null = null;
  if (modelManifest) {
    if (
      !isAcceptedLtxRunModelManifest(workflowPackage.packageId, modelManifest)
    ) {
      throw new Error("The prepared LTX receipt cites an unsupported model manifest.");
    }
    if (!input.modelVerification) {
      throw new Error(
        "The accepted LTX graph requires a fresh exact model dependency verification.",
      );
    }
    modelVerification =
      assertWorkflowModelDependencyVerificationMatchesManifest(
        input.modelVerification,
        modelManifest,
      );
    const graph = jsonObject(asJson(input.workflow));
    if (!graph) {
      throw new Error("The accepted LTX graph must be a JSON object.");
    }
    assertWorkflowModelManifestMatchesGraph(modelManifest, graph);
  } else if (input.modelVerification) {
    throw new Error(
      "Legacy LTX receipt preparation cannot acquire model verification retroactively.",
    );
  }

  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "submitted-graph:accepted",
    link: "submitted-graph",
    state: "present",
    payload: asJson({
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      promptId: input.promptId,
      graphSha256,
      graph: input.workflow,
      ...(modelVerification ? { modelVerification } : {}),
    }),
  });
}

export function recordLtxReferenceExecutedGraph(input: {
  runId: string;
  promptId: string;
  workflow: unknown;
  parityEvidence: unknown;
}): void {
  const graphSha256 = stableJsonSha256(input.workflow);
  const receipt = readGenerationReceipt(input.runId);
  const submitted = receipt.links["submitted-graph"].latestEvent;
  const submittedPayload = submitted?.payload;
  const submittedHash =
    submittedPayload !== null
      && typeof submittedPayload === "object"
      && !Array.isArray(submittedPayload)
      ? submittedPayload.graphSha256
      : null;
  if (
    receipt.status !== "available"
    || submitted?.state !== "present"
    || submittedHash !== graphSha256
  ) {
    throw new Error(
      "The executed LTX graph does not match this Run's accepted submitted graph.",
    );
  }
  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "present",
    payload: asJson({
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      promptId: input.promptId,
      graphSha256,
      graph: input.workflow,
      parity: durableParityEvidence(input.parityEvidence),
    }),
  });
}

export function recordLtxReferenceExecutionFailure(input: {
  runId: string;
  promptId: string;
  evidence: unknown;
}): void {
  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "executed-graph:terminal",
    link: "executed-graph",
    state: "failed",
    payload: asJson({
      promptId: input.promptId,
      evidence: durableParityEvidence(input.evidence),
    }),
  });
}

/** Hash the exact candidate file before project adoption and bind its probe. */
export async function recordLtxReferenceOutput(input: {
  runId: string;
  output: ComfyRef;
  durationSeconds: number;
  mediaKind: "video";
}): Promise<{ sha256: string; byteLength: number }> {
  const receipt = readGenerationReceipt(input.runId);
  if (receipt.status !== "available") {
    throw new Error(`Run ${input.runId} has no available Generation Receipt.`);
  }
  const submitted = exactReceiptEventPayload(receipt, "submitted-graph:accepted");
  const promptId = requiredReceiptText(submitted, "promptId", "submitted prompt id");
  const authority = readGenerationReceiptRunAuthority(input.runId);
  const snapshot = authority?.referenceSnapshot
    ? parseLtxReferenceJobSnapshot(authority.referenceSnapshot, {
        expectedRunId: input.runId,
      })
    : null;
  if (!snapshot) {
    throw new Error("LTX output authority requires the exact Run-owned reference snapshot.");
  }
  const checkpoint = readLtxReferenceSettlementCheckpoint(
    input.runId,
    promptId,
    snapshot,
  );
  if (
    checkpoint.inputIntegrityFailure !== null
    || checkpoint.executed.state !== "present"
    || checkpoint.output.state === "failed"
  ) {
    throw new Error(
      "LTX output authority requires accepted submission and verified terminal execution.",
    );
  }
  const artifact = await artifactIdentity(input.output);
  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "output-artifact:terminal",
    link: "output-artifact",
    state: "present",
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      artifactId: `sha256:${artifact.sha256}`,
      sha256: artifact.sha256,
      byteLength: artifact.byteLength,
      mediaKind: input.mediaKind,
      locator: artifact.locator,
    },
  });
  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "measurements:media-probe",
    link: "measurements",
    state: "present",
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      artifactSha256: artifact.sha256,
      measurements: [
        {
          instrument: LTX_REFERENCE_DURATION_INSTRUMENT,
          name: "durationSeconds",
          value: input.durationSeconds,
          visibilityLimits: null,
        },
      ],
      semanticMeasurements: {
        state: "not-run",
        reason:
          "Motion, identity, and composition instruments are not part of the reference-lane settlement yet.",
      },
    },
  });
  return { sha256: artifact.sha256, byteLength: artifact.byteLength };
}

function durationMeasurement(durationSeconds: number): GenerationReceiptMeasurement {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error("An LTX semantic measurement event requires a positive duration.");
  }
  return {
    instrument: LTX_REFERENCE_DURATION_INSTRUMENT,
    name: "durationSeconds",
    value: durationSeconds,
    visibilityLimits: null,
  };
}

function measuredDuration(value: JsonValue | undefined): number | null {
  const payload = jsonObject(value);
  if (!Array.isArray(payload?.measurements)) return null;
  const durations = payload.measurements
    .map((candidate) => jsonObject(candidate))
    .filter((candidate) => candidate?.name === "durationSeconds");
  if (durations.length !== 1) return null;
  const duration = durations[0];
  const instrument = jsonObject(duration?.instrument);
  return (
    instrument?.id === LTX_REFERENCE_DURATION_INSTRUMENT.id
    && instrument.version === LTX_REFERENCE_DURATION_INSTRUMENT.version
    && duration?.visibilityLimits === null
    && typeof duration.value === "number"
    && Number.isFinite(duration.value)
    && duration.value > 0
  )
    ? duration.value
    : null;
}

function requireReceiptOutputSha256(runId: string, expectedSha256: string): void {
  const receipt = readGenerationReceipt(runId);
  if (receipt.status !== "available") {
    throw new Error(`Run ${runId} has no available Generation Receipt.`);
  }
  const output = exactTerminalLinkEvent(
    receipt,
    "output-artifact",
    "output-artifact:terminal",
  );
  const payload = jsonObject(output?.payload);
  if (
    output?.state !== "present"
    || typeof payload?.sha256 !== "string"
    || payload.sha256 !== expectedSha256
  ) {
    throw new Error("LTX semantic measurements do not match this Run's output SHA-256.");
  }
}

/**
 * Explicitly opt one exact successful-output candidate into the advisory CPU
 * instruments. Startup recovery scans only this event key, never historical
 * semanticMeasurements:not-run placeholders.
 */
export function recordLtxReferenceSemanticMeasurementsRequested(input: {
  runId: string;
  artifactSha256: string;
  durationSeconds: number;
}): void {
  requireReceiptOutputSha256(input.runId, input.artifactSha256);
  const receipt = readGenerationReceipt(input.runId);
  const mediaProbe = receipt.history.find(
    (event) => event.eventKey === "measurements:media-probe",
  );
  const mediaProbePayload = jsonObject(mediaProbe?.payload);
  if (
    mediaProbe?.state !== "present"
    || mediaProbePayload?.artifactSha256 !== input.artifactSha256
    || measuredDuration(mediaProbe?.payload) !== input.durationSeconds
  ) {
    throw new Error(
      "LTX semantic measurement request does not match the receipt-bound media probe.",
    );
  }
  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
    link: "measurements",
    state: "present",
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      artifactSha256: input.artifactSha256,
      measurements: [durationMeasurement(input.durationSeconds)],
      semanticMeasurements: {
        state: "queued",
        instrumentSet: "ltx-reference-semantic-v1",
        advisory: true,
      },
    },
  });
}

/**
 * Append the terminal advisory observation. A scorer failure is represented as
 * a present measurement fact so it cannot erase the already-proven duration or
 * turn a successful generation Run into a failed Run.
 */
export function recordLtxReferenceSemanticMeasurementsTerminal(input: {
  runId: string;
  artifactSha256: string;
  durationSeconds: number;
  outcome:
    | { state: "complete"; measurements: GenerationReceiptMeasurement[] }
    | {
        state: "failed";
        reason: string;
        measurements?: GenerationReceiptMeasurement[];
      };
}): void {
  requireReceiptOutputSha256(input.runId, input.artifactSha256);
  const receipt = readGenerationReceipt(input.runId);
  const requested = receipt.history.find(
    (event) => event.eventKey === LTX_REFERENCE_SEMANTIC_REQUEST_EVENT_KEY,
  );
  const requestedPayload = jsonObject(requested?.payload);
  if (
    receipt.run?.status !== "succeeded"
    || requested?.state !== "present"
    || requestedPayload?.artifactSha256 !== input.artifactSha256
    || measuredDuration(requested?.payload) !== input.durationSeconds
  ) {
    throw new Error(
      "LTX semantic measurements require an explicit request on a succeeded Run.",
    );
  }
  if (input.outcome.state === "failed" && !input.outcome.reason.trim()) {
    throw new Error("An LTX semantic measurement failure requires a reason.");
  }

  const semanticMeasurement: GenerationReceiptMeasurement =
    input.outcome.state === "complete"
      ? {
          instrument: { id: "ltx-reference-semantic-suite", version: "1" },
          name: "semanticMeasurementStatus",
          value: { state: "complete" },
          visibilityLimits: {
            advisory: true,
            note:
              "Identity scores are confounded by pose, lighting, crop, softness, and compression.",
          },
        }
      : {
          instrument: { id: "ltx-reference-semantic-suite", version: "1" },
          name: "semanticMeasurementStatus",
          value: { state: "failed", reason: input.outcome.reason },
          visibilityLimits: { advisory: true },
        };

  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: LTX_REFERENCE_SEMANTIC_TERMINAL_EVENT_KEY,
    link: "measurements",
    state: "present",
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      artifactSha256: input.artifactSha256,
      measurements: [
        durationMeasurement(input.durationSeconds),
        semanticMeasurement,
        ...(input.outcome.measurements ?? []),
      ],
      semanticMeasurements:
        input.outcome.state === "complete"
          ? {
              state: "complete",
              instrumentSet: "ltx-reference-semantic-v1",
              advisory: true,
            }
          : {
              state: "failed",
              instrumentSet: "ltx-reference-semantic-v1",
              advisory: true,
              reason: input.outcome.reason,
            },
    },
  });
}

/** Record that execution reached output validation but no adoptable artifact existed. */
export function recordLtxReferenceOutputFailure(input: {
  runId: string;
  reason: string;
  /** Include only a traversal-safe ref; invalid locators must not enter evidence. */
  output?: ComfyRef | null;
}): void {
  if (!input.reason.trim()) {
    throw new Error("An LTX output failure receipt requires a reason.");
  }
  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: GENERATION_EVIDENCE_EPOCH,
    eventKey: "output-artifact:terminal",
    link: "output-artifact",
    state: "failed",
    payload: {
      reason: input.reason,
      ...(input.output && !badRef(input.output)
        ? { locator: artifactLocator(input.output) }
        : {}),
    },
  });
}

/** A Verdict is accepted only for the bytes already bound to this Run. */
export async function recordLtxReferenceHumanVerdict(input: {
  runId: string;
  output: ComfyRef;
  verdict: "approved" | "rejected";
  note?: string | null;
  /** A displayed image's exact bytes, when the caller has a review binding. */
  expectedArtifactSha256?: string;
  /** Stable artist request identity allows a later review without replacing history. */
  eventKey?: string;
  expectedResource?: { projectId: string; shotId: string };
  /** Legacy/manual callers remain human; a delegated simulation must say agent. */
  actor?: "human" | "agent";
  /** Correct attribution only, retaining the original immutable decision. */
  attributionCorrection?: { eventId: string; reason: string; sourceMessageId: string };
}): Promise<void> {
  const actor = input.actor ?? "human";
  if (actor !== "human" && actor !== "agent") throw new Error("A review actor must be human or agent.");
  const correction = input.attributionCorrection;
  if (correction !== undefined && (actor !== "agent" || !correction || typeof correction !== "object"
    || Object.keys(correction).sort().join() !== "eventId,reason,sourceMessageId"
    || typeof correction.eventId !== "string" || !/^[a-f0-9]{64}$/.test(correction.eventId)
    || typeof correction.reason !== "string" || !correction.reason.trim() || correction.reason.length > 4000
    || typeof correction.sourceMessageId !== "string" || !correction.sourceMessageId.trim() || correction.sourceMessageId.length > 200
    || typeof input.eventKey !== "string" || !input.eventKey.trim())) {
    throw new Error("An agent attribution correction requires the exact prior event, reason, recorded source message and stable request key.");
  }
  const artifact = await artifactIdentity(input.output);
  if (input.expectedArtifactSha256 !== undefined && input.expectedArtifactSha256 !== artifact.sha256) {
    throw new Error("The reviewed image bytes changed. Review the current image before recording a verdict.");
  }
  const receipt = readGenerationReceipt(input.runId);
  if (receipt.status !== "available") {
    throw new Error(`Run ${input.runId} has no available Generation Receipt.`);
  }
  if (input.expectedResource) {
    const authority = readGenerationReceiptRunAuthority(input.runId);
    if (!authority || authority.projectId !== input.expectedResource.projectId || authority.shotId !== input.expectedResource.shotId) {
      throw new Error("The reviewed Run belongs to another project or Shot.");
    }
  }
  // Generic packages carry role-bound v2 outputs; legacy LTX keeps its strict
  // terminal-event reader. Both sign the bytes that this exact Run produced.
  const roleBoundOutputs = receipt.artifacts.outputs.filter(output => output.contractVersion === 2);
  let matchesOutput: boolean;
  if (roleBoundOutputs.length) {
    matchesOutput = roleBoundOutputs.some(output => output.state === "present" && output.identity?.sha256 === artifact.sha256
      && output.identity.byteLength === artifact.byteLength
      && output.identity.locator.filename === input.output.filename && output.identity.locator.subfolder === input.output.subfolder
      && output.identity.locator.type === input.output.type);
  } else {
    const outputEvent = exactTerminalLinkEvent(receipt, "output-artifact", "output-artifact:terminal");
    const payload = outputEvent?.payload;
    matchesOutput = outputEvent?.state === "present" && !!payload && typeof payload === "object" && !Array.isArray(payload)
      && payload.sha256 === artifact.sha256;
  }
  if (!matchesOutput) {
    throw new Error("Human Verdict artifact does not match this Run's output SHA-256.");
  }

  if (correction) {
    const prior = receipt.history.find(event => event.eventId === correction.eventId);
    const payload = jsonObject(prior?.payload);
    if (!prior || prior.runId !== input.runId || prior.link !== "human-verdict" || prior.state !== "present"
      || payload?.actor !== "human" || payload.artifactSha256 !== artifact.sha256
      || payload.verdict !== input.verdict || (payload.note ?? null) !== (input.note ?? null)) {
      throw new Error("Attribution correction must preserve the same exact prior human decision, artifact, verdict and note.");
    }
    const replay = receipt.history.find(event => event.eventKey === input.eventKey);
    const latest = receipt.history.filter(event => event.link === "human-verdict" && event.state === "present").at(-1);
    if (!replay && latest?.eventId !== prior.eventId) {
      throw new Error("The current review decision changed. Only the latest exact verdict can receive a new attribution correction.");
    }
  }

  appendGenerationReceiptEvidence({
    runId: input.runId,
    evidenceEpoch: receipt.evidenceEpoch!,
    eventKey: input.eventKey ?? `human-verdict:${input.verdict}`,
    link: "human-verdict",
    state: "present",
    payload: {
      contractVersion: GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
      artifactSha256: artifact.sha256,
      verdict: input.verdict,
      actor,
      note: input.note ?? null,
      ...(correction ? { attributionCorrection: {
        eventId: correction.eventId, reason: correction.reason, sourceMessageId: correction.sourceMessageId,
      } } : {}),
    },
  });
}
