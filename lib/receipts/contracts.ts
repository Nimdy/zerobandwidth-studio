import { isPrismAttentionMeasurementEvent } from "./prism-attention";
import {assertPrismFaceStopDecision,prismFaceStopEventKey} from "./prism-face-stop";
import { assertEarlyFacePrismMeasurement } from "@/lib/lab/prism-early-face-parity";
import { assertPrismFaceObservation, prismFaceEventKey } from "./prism-face-observation";
import { assertPrismParityMeasurementPayload } from "@/lib/lab/prism-exact-configuration";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { assertExecutionMemoryPayload, executionMemoryEventKey, EXECUTION_MEMORY_CONTRACT_VERSION, EXECUTION_MEMORY_EVENT_PREFIX } from "@/lib/receipts/execution-memory";
import {
  GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION,
  GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION,
  type GenerationReceiptJsonObject,
  type GenerationReceiptLink,
  type GenerationReceiptState,
  type JsonValue,
} from "@/lib/receipts/types";

const SHA256 = /^[a-f0-9]{64}$/;
const ARTIFACT_ROLE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const ARTIFACT_BINDING = /^(input|output):[a-z][a-z0-9]*(?:-[a-z0-9]+)*:[0-9]+$/;
const LEGACY_ARTIFACT_BINDING = /^legacy:(input-artifact|output-artifact):[a-f0-9]{64}$/;

export interface GenerationReceiptPayloadContractContext {
  /** Required for v2 output bindings so producer evidence can name its Run. */
  runId?: string;
  /** Required for execution measurements, whose semantic key binds the exact observation. */
  eventKey?: string;
}

function isObject(value: JsonValue): value is GenerationReceiptJsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fail(link: GenerationReceiptLink, message: string): never {
  throw new Error(`Generation Receipt ${link} payload contract v1: ${message}`);
}

function failArtifactV2(link: GenerationReceiptLink, message: string): never {
  throw new Error(`Generation Receipt ${link} artifact payload contract v2: ${message}`);
}

function text(
  object: GenerationReceiptJsonObject,
  key: string,
  link: GenerationReceiptLink,
): string {
  const value = object[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    fail(link, `${key} must be a non-empty string.`);
  }
  return value;
}

function sha256(
  object: GenerationReceiptJsonObject,
  key: string,
  link: GenerationReceiptLink,
): string {
  const value = text(object, key, link);
  if (!SHA256.test(value)) fail(link, `${key} must be a lowercase full SHA-256.`);
  return value;
}

function validateAbsentOrFailed(
  link: GenerationReceiptLink,
  state: Exclude<GenerationReceiptState, "present">,
  payload: JsonValue,
): void {
  if (payload === null) {
    if (state === "failed") fail(link, "failed evidence requires a reason or evidence object.");
    return;
  }
  if (typeof payload === "string" && payload.trim().length > 0) return;
  if (isObject(payload)) {
    if (Object.keys(payload).length === 0) fail(link, `${state} evidence cannot be an empty object.`);
    if (state === "failed") {
      const hasReason = typeof payload.reason === "string" && payload.reason.trim().length > 0;
      const hasEvidence = Object.hasOwn(payload, "evidence");
      if (!hasReason && !hasEvidence) {
        fail(link, "failed evidence must include a non-empty reason or an explicit evidence field.");
      }
    } else {
      text(payload, "reason", link);
    }
    return;
  }
  fail(link, `${state} evidence must be null, a non-empty reason, or an evidence object.`);
}

function validateWorkflowPackage(
  link: GenerationReceiptLink,
  payload: GenerationReceiptJsonObject,
): void {
  const packageId = text(payload, "packageId", link);
  const revisionId = text(payload, "revisionId", link);
  const rawSourceSha256 = sha256(payload, "rawSourceSha256", link);
  sha256(payload, "sourceGraphSha256", link);
  if (revisionId !== `${packageId}@sha256:${rawSourceSha256}`) {
    fail(link, "revisionId must equal <packageId>@sha256:<rawSourceSha256>.");
  }
  if (!Object.hasOwn(payload, "resource")) return;
  if (!isObject(payload.resource)) {
    fail(link, "resource must be an object when source evidence is recorded.");
  }
  const resource = payload.resource;
  const expectedKeys = ["id", "sourceSha256", "sourceSnapshot", "type"];
  const observedKeys = Object.keys(resource).sort();
  if (
    observedKeys.length !== expectedKeys.length
    || observedKeys.some((key, index) => key !== expectedKeys[index])
  ) {
    fail(link, "resource must contain exactly type, id, sourceSnapshot, and sourceSha256.");
  }
  const resourceType = text(resource, "type", link);
  if (!ARTIFACT_ROLE.test(resourceType)) {
    fail(link, "resource.type must be a lowercase hyphenated machine id.");
  }
  const resourceId = text(resource, "id", link);
  if (resourceId !== resourceId.trim()) {
    fail(link, "resource.id must not contain surrounding whitespace.");
  }
  sha256(resource, "sourceSha256", link);
  if (!isObject(resource.sourceSnapshot)) {
    fail(link, "resource.sourceSnapshot must be an exact JSON object.");
  }
}

function validateDeclaredBindings(
  link: GenerationReceiptLink,
  payload: GenerationReceiptJsonObject,
): void {
  if (!Array.isArray(payload.slots)) fail(link, "slots must be an explicit array.");
  const names = new Set<string>();
  const paths = new Set<string>();
  for (const [index, candidate] of payload.slots.entries()) {
    if (!isObject(candidate)) fail(link, `slots[${index}] must be an object.`);
    const name = text(candidate, "name", link);
    if (names.has(name)) fail(link, `slot name ${JSON.stringify(name)} is duplicated.`);
    names.add(name);
    if (!Array.isArray(candidate.path) || candidate.path.length === 0) {
      fail(link, `slot ${JSON.stringify(name)} must have a non-empty path.`);
    }
    for (const segment of candidate.path) {
      if (
        typeof segment !== "string"
        && !(typeof segment === "number" && Number.isSafeInteger(segment) && segment >= 0)
      ) {
        fail(link, `slot ${JSON.stringify(name)} has an invalid path segment.`);
      }
    }
    const pathKey = JSON.stringify(candidate.path);
    if (paths.has(pathKey)) fail(link, `slot path ${pathKey} is duplicated.`);
    paths.add(pathKey);
    if (!Object.hasOwn(candidate, "expected")) {
      fail(link, `slot ${JSON.stringify(name)} must include its exact expected value.`);
    }
  }
}

function validateGraph(
  link: GenerationReceiptLink,
  payload: GenerationReceiptJsonObject,
): void {
  const claimed = sha256(payload, "graphSha256", link);
  if (!isObject(payload.graph) || Object.keys(payload.graph).length === 0) {
    fail(link, "graph must be the non-empty exact submitted/executed graph object.");
  }
  const observed = stableJsonSha256(payload.graph);
  if (claimed !== observed) {
    fail(link, `graphSha256 mismatch: expected ${observed}, received ${claimed}.`);
  }
}

function validateArtifact(
  link: GenerationReceiptLink,
  payload: GenerationReceiptJsonObject,
): void {
  const digest = sha256(payload, "sha256", link);
  if (text(payload, "artifactId", link) !== `sha256:${digest}`) {
    fail(link, "artifactId must equal sha256:<sha256> for the exact artifact bytes.");
  }
  if (!Number.isSafeInteger(payload.byteLength) || (payload.byteLength as number) < 0) {
    fail(link, "byteLength must be a non-negative safe integer.");
  }
  text(payload, "mediaKind", link);
  if (!isObject(payload.locator) || Object.keys(payload.locator).length === 0) {
    fail(link, "locator must be a non-empty object identifying where the artifact was observed.");
  }
}

function artifactV2Text(
  object: GenerationReceiptJsonObject,
  key: string,
  link: GenerationReceiptLink,
): string {
  const value = object[key];
  if (typeof value !== "string" || value.trim().length === 0) {
    failArtifactV2(link, `${key} must be a non-empty string.`);
  }
  return value;
}

function artifactV2Id(
  object: GenerationReceiptJsonObject,
  key: string,
  link: GenerationReceiptLink,
): string {
  const value = artifactV2Text(object, key, link);
  if (!value.startsWith("sha256:") || !SHA256.test(value.slice("sha256:".length))) {
    failArtifactV2(link, `${key} must equal sha256:<lowercase full SHA-256>.`);
  }
  return value;
}

function artifactDirection(link: GenerationReceiptLink): "input" | "output" {
  return link === "input-artifact" ? "input" : "output";
}

function validateArtifactReferenceBindingId(
  value: string,
  link: GenerationReceiptLink,
): void {
  if (!ARTIFACT_BINDING.test(value) && !LEGACY_ARTIFACT_BINDING.test(value)) {
    failArtifactV2(link, `artifact reference bindingId ${JSON.stringify(value)} is malformed.`);
  }
}

function validateArtifactProducerV2(
  link: "input-artifact" | "output-artifact",
  payload: GenerationReceiptJsonObject,
  bindingId: string,
  context: GenerationReceiptPayloadContractContext,
): void {
  if (!isObject(payload.producer)) {
    failArtifactV2(link, "producer must be explicit evidence.");
  }
  const producer = payload.producer;
  if (producer.state === "present") {
    const runId = artifactV2Text(producer, "runId", link);
    const producerBindingId = artifactV2Text(producer, "bindingId", link);
    validateArtifactReferenceBindingId(producerBindingId, link);
    if (
      !producerBindingId.startsWith("output:")
      && !producerBindingId.startsWith("legacy:output-artifact:")
    ) {
      failArtifactV2(link, "producer.bindingId must identify an output binding.");
    }
    if (link === "output-artifact") {
      if (!context.runId) {
        failArtifactV2(link, "output producer validation requires the event Run id.");
      }
      if (runId !== context.runId || producerBindingId !== bindingId) {
        failArtifactV2(link, "an output binding must name itself and its event Run as producer.");
      }
    }
    return;
  }
  if (producer.state === "missing" || producer.state === "not-applicable") {
    artifactV2Text(producer, "reason", link);
    if (link === "output-artifact") {
      failArtifactV2(link, "an output binding's producer is always its event Run.");
    }
    return;
  }
  failArtifactV2(link, "producer.state must be present, missing, or not-applicable.");
}

function validateArtifactDerivationV2(
  link: "input-artifact" | "output-artifact",
  payload: GenerationReceiptJsonObject,
  bindingId: string,
  context: GenerationReceiptPayloadContractContext,
): void {
  if (!isObject(payload.derivedFrom)) {
    failArtifactV2(link, "derivedFrom must be explicit evidence.");
  }
  const derivedFrom = payload.derivedFrom;
  if (derivedFrom.state === "present") {
    if (!Array.isArray(derivedFrom.artifacts) || derivedFrom.artifacts.length === 0) {
      failArtifactV2(link, "derivedFrom.artifacts must contain at least one binding reference.");
    }
    const references = new Set<string>();
    for (const [index, candidate] of derivedFrom.artifacts.entries()) {
      if (!isObject(candidate)) {
        failArtifactV2(link, `derivedFrom.artifacts[${index}] must be an object.`);
      }
      const runId = artifactV2Text(candidate, "runId", link);
      const referenceBindingId = artifactV2Text(candidate, "bindingId", link);
      validateArtifactReferenceBindingId(referenceBindingId, link);
      const artifactId = artifactV2Id(candidate, "artifactId", link);
      const key = `${runId}\u0000${referenceBindingId}\u0000${artifactId}`;
      if (references.has(key)) {
        failArtifactV2(link, `derivedFrom.artifacts[${index}] duplicates an earlier reference.`);
      }
      references.add(key);
      if (context.runId === runId && bindingId === referenceBindingId) {
        failArtifactV2(link, "an artifact binding cannot derive from itself.");
      }
    }
    return;
  }
  if (derivedFrom.state === "missing" || derivedFrom.state === "not-applicable") {
    artifactV2Text(derivedFrom, "reason", link);
    return;
  }
  failArtifactV2(link, "derivedFrom.state must be present, missing, or not-applicable.");
}

function validateArtifactV2(
  link: "input-artifact" | "output-artifact",
  state: GenerationReceiptState,
  payload: GenerationReceiptJsonObject,
  context: GenerationReceiptPayloadContractContext,
): void {
  if (payload.contractVersion !== GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION) {
    failArtifactV2(
      link,
      `contractVersion must be ${GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION}.`,
    );
  }
  const role = artifactV2Text(payload, "role", link);
  if (!ARTIFACT_ROLE.test(role)) {
    failArtifactV2(link, "role must be a lowercase hyphenated machine id.");
  }
  if (!Number.isSafeInteger(payload.ordinal) || (payload.ordinal as number) < 0) {
    failArtifactV2(link, "ordinal must be a non-negative safe integer.");
  }
  const bindingId = artifactV2Text(payload, "bindingId", link);
  const expectedBindingId = `${artifactDirection(link)}:${role}:${String(payload.ordinal)}`;
  if (bindingId !== expectedBindingId) {
    failArtifactV2(link, `bindingId must equal ${JSON.stringify(expectedBindingId)}.`);
  }
  artifactV2Text(payload, "mediaKind", link);
  validateArtifactProducerV2(link, payload, bindingId, context);
  validateArtifactDerivationV2(link, payload, bindingId, context);

  const identityKeys = ["artifactId", "sha256", "byteLength", "locator"];
  if (state !== "present") {
    artifactV2Text(payload, "reason", link);
    if (identityKeys.some((key) => Object.hasOwn(payload, key))) {
      failArtifactV2(link, `${state} binding evidence cannot claim an exact artifact identity.`);
    }
    return;
  }

  const digest = artifactV2Text(payload, "sha256", link);
  if (!SHA256.test(digest)) {
    failArtifactV2(link, "sha256 must be a lowercase full SHA-256.");
  }
  if (artifactV2Id(payload, "artifactId", link) !== `sha256:${digest}`) {
    failArtifactV2(link, "artifactId must equal sha256:<sha256> for the exact artifact bytes.");
  }
  if (!Number.isSafeInteger(payload.byteLength) || (payload.byteLength as number) < 0) {
    failArtifactV2(link, "byteLength must be a non-negative safe integer.");
  }
  if (!isObject(payload.locator) || Object.keys(payload.locator).length === 0) {
    failArtifactV2(link, "locator must be a non-empty object identifying the observed bytes.");
  }
}

function validateMeasurements(
  link: GenerationReceiptLink,
  payload: GenerationReceiptJsonObject,
): void {
  sha256(payload, "artifactSha256", link);
  if (!Array.isArray(payload.measurements) || payload.measurements.length === 0) {
    fail(link, "measurements must contain at least one instrument result.");
  }
  for (const [index, candidate] of payload.measurements.entries()) {
    if (!isObject(candidate)) fail(link, `measurements[${index}] must be an object.`);
    if (!isObject(candidate.instrument)) {
      fail(link, `measurements[${index}].instrument must be an object.`);
    }
    text(candidate.instrument, "id", link);
    text(candidate.instrument, "version", link);
    text(candidate, "name", link);
    if (!Object.hasOwn(candidate, "value")) {
      fail(link, `measurements[${index}] must include value.`);
    }
    if (!Object.hasOwn(candidate, "visibilityLimits")) {
      fail(link, `measurements[${index}] must explicitly include visibilityLimits.`);
    }
  }
}

function validateVerdict(
  link: GenerationReceiptLink,
  payload: GenerationReceiptJsonObject,
): void {
  sha256(payload, "artifactSha256", link);
  text(payload, "verdict", link);
  text(payload, "actor", link);
  if (
    Object.hasOwn(payload, "note")
    && payload.note !== null
    && typeof payload.note !== "string"
  ) {
    fail(link, "note must be a string or null.");
  }
}

/**
 * Validate the versioned semantic contract for one fixed receipt link.
 * Cross-link equality (for example a measurement/verdict artifact SHA matching
 * the output link) remains adapter-owned because this primitive validates one
 * append at a time. The reference adapter constructs those claims from the
 * same hashed artifact and tests their equality.
 */
export function assertGenerationReceiptPayloadContract(
  link: GenerationReceiptLink,
  state: GenerationReceiptState,
  payload: JsonValue,
  context: GenerationReceiptPayloadContractContext = {},
): void {

  if (link === "measurements" && context.eventKey?.startsWith("measurements:prism-attention:")) {
    if (!context.runId) throw new Error("Attention facts need an exact Run identity.");
    isPrismAttentionMeasurementEvent({link,state,eventKey:context.eventKey,runId:context.runId,payload});
    return;
  }
  if (link === "measurements" && context.eventKey?.startsWith("measurements:prism-face-stop:")) {
    if(state!=="present"||!context.runId)throw Error("Early face Stop needs present exact Run evidence.");
    assertPrismFaceStopDecision(payload,context.runId);
    if(context.eventKey!==prismFaceStopEventKey(payload))throw Error("Early face Stop event identity differs.");
    return;
  }
  if (link === "measurements" && context.eventKey?.startsWith("measurements:prism-face:")) {
    if (state !== "present" || !context.runId) throw new Error("Early face facts need a present report and exact Run identity; they are advisory.");
    assertPrismFaceObservation(payload, context.runId);
    if (context.eventKey !== prismFaceEventKey(payload)) throw new Error("Early face callback event identity differs from its policy.");
    return;
  }
  if (link === "measurements" && context.eventKey?.startsWith("measurements:prism-parity:v2:")) {
    if (state !== "present" || !context.runId) throw new Error("Completed-workload parity needs its observed Run identity");
    assertEarlyFacePrismMeasurement(payload, context.runId, context.eventKey);
    return;
  }
  if (link === "measurements" && context.eventKey?.startsWith("measurements:prism-parity:v1:")) {
    if (state !== "present" || !context.runId) throw new Error("Prism parity intake needs its observed Run identity");
    assertPrismParityMeasurementPayload(payload, context.runId, context.eventKey);
    return;
  }
  if (link === "measurements" && (
    (isObject(payload) && payload.contractVersion === EXECUTION_MEMORY_CONTRACT_VERSION)
    || context.eventKey?.startsWith(EXECUTION_MEMORY_EVENT_PREFIX)
  )) {
    if (state !== "present" || !context.runId) throw new Error("Execution memory evidence needs a present observation and its Run identity; failure of execution is recorded inside the observation.");
    assertExecutionMemoryPayload(payload, context.runId);
    if (context.eventKey !== executionMemoryEventKey(payload)) throw new Error("Execution memory eventKey must bind the exact observation.");
    return;
  }
  if (
    (link === "input-artifact" || link === "output-artifact")
    && isObject(payload)
    && payload.contractVersion === GENERATION_RECEIPT_ARTIFACT_PAYLOAD_CONTRACT_VERSION
  ) {
    validateArtifactV2(link, state, payload, context);
    return;
  }
  if (
    (link === "input-artifact" || link === "output-artifact")
    && isObject(payload)
    && Object.hasOwn(payload, "contractVersion")
    && payload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION
  ) {
    failArtifactV2(link, `unsupported contractVersion ${String(payload.contractVersion)}.`);
  }
  if (state !== "present") {
    validateAbsentOrFailed(link, state, payload);
    return;
  }
  if (!isObject(payload)) fail(link, "present evidence must be an object.");
  if (payload.contractVersion !== GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION) {
    fail(
      link,
      `contractVersion must be ${GENERATION_RECEIPT_PAYLOAD_CONTRACT_VERSION}.`,
    );
  }

  switch (link) {
    case "intent":
      if (Object.keys(payload).some((key) => key !== "contractVersion")) return;
      fail(link, "intent must contain at least one explicit fact.");
    case "workflow-package":
      return validateWorkflowPackage(link, payload);
    case "declared-bindings":
      return validateDeclaredBindings(link, payload);
    case "submitted-graph":
    case "executed-graph":
      return validateGraph(link, payload);
    case "input-artifact":
    case "output-artifact":
      return validateArtifact(link, payload);
    case "measurements":
      return validateMeasurements(link, payload);
    case "human-verdict":
      return validateVerdict(link, payload);
  }
}
