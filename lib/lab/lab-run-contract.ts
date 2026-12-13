import { LabRunContractError } from "./lab-run-contract-error";
import { labRunOutputPrefix, labRunInputPlans, labRunBindings } from "./lab-run-bindings";
import { isLabAttentionPackageId, attentionSlotStringLimit, parseLabAttentionSelections } from "@/lib/lab/lab-attention-slots";
import "server-only";
import { parseEarlyFaceObservationPolicy, type EarlyFaceObservationPolicy } from "@/lib/lab/lab-early-face-policy";

import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import { composeAdapterModelManifest, WorkflowAdapterOverlayError } from "@/lib/comfy/workflow-adapter-overlay";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import { readAdapter } from "@/lib/adapters/adapter-store";
import {
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  LAB_MAX_SEED,
  LAB_MAX_SEEDS_PER_REQUEST,
  LAB_MODES,
  LAB_PROMPT_MAX_CHARS,
  isLabModeId,
  type LabModeId,
  type LabSlotValue,
} from "@/lib/lab/lab-modes";
import { labPackageBinding, type LabPackageBinding } from "@/lib/lab/lab-package-bindings";

/**
 * THE EXACT, RECEIPTED CONTRACT FOR ONE R&D LAB RUN.
 *
 * A Lab Run is library-scoped (project `__library__`, no Shot, no stage) and
 * owns itself: its resource id IS its Run id, so two Lab Runs never compete
 * for a resource and "x 4 seeds" is four ordinary Runs in the one queue.
 *
 * THE INTENT IS CLOSED. A request carries a mode, a package and its expected
 * revision, the prompt bytes, an optional negative (only where the package
 * declares one), ordered input SHA-256s, the artist's slot values, seeds, and
 * optionally the Run it varies. Any other key is refused with its name, so a
 * `characterId`, `projectId` or `styleContract` sent by a confused client is a
 * 400 rather than a field silently dropped (tests/lab-run-admission.test.mjs).
 *
 * THE BOUND PROMPT IS THE REQUEST'S BYTES. The payload is rebuilt from the
 * source snapshot at every boundary (`assertLabRunPayload`) and must equal it
 * byte for byte, so nothing between the artist's textarea and the prompt slot
 * can add, trim or rewrite a character.
 */

export const LAB_RUN_RESOURCE_TYPE = "lab-run" as const;
export const LAB_RUN_RECIPE_ID = "lab-run" as const;
export const LAB_RUN_RECIPE_VERSION = "1" as const;
export const LAB_RUN_EVIDENCE_EPOCH = "generation-receipt-v1:lab-run:2026-09-26" as const;

export type LabRunRelation = "variant-of" | "retry-of";

const SHA256 = /^[a-f0-9]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const EXTENSION = /^[a-z0-9]{1,8}$/;
const KNOB = /^[A-Za-z][A-Za-z0-9:_-]{0,63}$/;

export { LabRunContractError } from "./lab-run-contract-error";
export interface LabRunInputRef {
  readonly ordinal: number;
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
  readonly mediaKind: string;
}

interface LabRunSourceFields {
  readonly kind: "lab-run";
  readonly runId: string;
  readonly mode: LabModeId;
  readonly packageId: string;
  readonly expectedRevision: string;
  readonly prompt: string;
  readonly negativePrompt: string | null;
  readonly inputs: readonly LabRunInputRef[];
  /**
   * The artist's slot values. Numbers, and (since the video modes,
   * 2026-09-26) the literal an enum option binds, such as a stage-2 sigma
   * ladder string. A source written before then holds numbers only and still
   * parses.
   */
  readonly slotValues: Readonly<Record<string, LabSlotValue>>;
  readonly seed: number;
  readonly parentRunId: string | null;
  readonly relation: LabRunRelation | null;
  readonly variedKnob: string | null;
}

/** Version 1 keeps its exact historical shape/hash. Only an explicit policy creates v2. */
export type LabRunSourceSnapshot = LabRunSourceFields & (
  | { readonly version: 1; readonly earlyFaceObservation?: never }
  | { readonly version: 2; readonly earlyFaceObservation: EarlyFaceObservationPolicy }
);

export interface LabRunRequest {
  readonly earlyFaceObservation?: EarlyFaceObservationPolicy;
  readonly mode: LabModeId;
  readonly packageId: string;
  readonly expectedRevision: string;
  readonly prompt: string;
  readonly negativePrompt: string | null;
  readonly inputs: readonly string[];
  readonly slotValues: Readonly<Record<string, unknown>>;
  readonly seeds: readonly number[];
  readonly parentRunId: string | null;
  readonly variedKnob: string | null;
}

/** Every key a Lab request may carry. There is deliberately no project, cast, place, item, style or Director field. */
export const LAB_RUN_REQUEST_KEYS = Object.freeze([
  "mode", "packageId", "expectedRevision", "prompt", "negativePrompt",
  "inputs", "slotValues", "seeds", "parentRunId", "variedKnob", "earlyFaceObservation",
]);
const REQUIRED_REQUEST_KEYS = ["mode", "packageId", "expectedRevision", "prompt", "inputs", "seeds"];
const SOURCE_KEYS = [
  "version", "kind", "runId", "mode", "packageId", "expectedRevision", "prompt", "negativePrompt",
  "inputs", "slotValues", "seed", "parentRunId", "relation", "variedKnob",
];

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");
}

function invalidRequest(message: string): never {
  throw new LabRunContractError("invalid-request", message);
}

function checkPrompt(prompt: unknown, label: string, required: boolean): string {
  if (typeof prompt !== "string") invalidRequest(`${label} must be text.`);
  if (required && prompt.trim().length === 0) invalidRequest(`${label} is empty; the Lab binds exactly what you type and adds nothing.`);
  if (prompt.length > LAB_PROMPT_MAX_CHARS) invalidRequest(`${label} is ${prompt.length} characters; the limit is ${LAB_PROMPT_MAX_CHARS}.`);
  return prompt;
}

/** Parse one request body. Unknown keys are refused BY NAME; nothing is ignored. */
export function parseLabRunRequest(value: unknown): LabRunRequest {
  const body = record(value);
  if (!body) invalidRequest("The Lab request must be a JSON object.");
  const unexpected = Object.keys(body).filter((key) => !LAB_RUN_REQUEST_KEYS.includes(key));
  if (unexpected.length > 0) {
    invalidRequest(
      `The Lab binds only your words, your pictures and the package's own slots; it has no field for ${unexpected.join(", ")}.`,
    );
  }
  const missing = REQUIRED_REQUEST_KEYS.filter((key) => !Object.hasOwn(body, key));
  if (missing.length > 0) invalidRequest(`The Lab request is missing ${missing.join(", ")}.`);
  if (!isLabModeId(body.mode)) invalidRequest(`Unknown Lab mode ${JSON.stringify(body.mode)}.`);
  if (typeof body.packageId !== "string" || body.packageId.length === 0) invalidRequest("packageId must name a package.");
  if (typeof body.expectedRevision !== "string" || body.expectedRevision.length === 0) {
    invalidRequest("expectedRevision must name the exact package revision the form showed.");
  }
  /* Only a mode that binds the source's own words (Upscale) may bind none; every other prompt is the artist's and must exist. */
  const prompt = checkPrompt(body.prompt, "The prompt", !LAB_MODES[body.mode].promptOptional);
  const negativePrompt = body.negativePrompt === undefined || body.negativePrompt === null
    ? null
    : checkPrompt(body.negativePrompt, "The negative", false);
  if (!Array.isArray(body.inputs) || body.inputs.some((sha) => typeof sha !== "string" || !SHA256.test(sha))) {
    invalidRequest("inputs must be an ordered list of SHA-256 digests from the Lab input store.");
  }
  if (body.slotValues !== undefined && !record(body.slotValues)) invalidRequest("slotValues must be an object.");
  if (
    !Array.isArray(body.seeds)
    || body.seeds.length < 1
    || body.seeds.length > LAB_MAX_SEEDS_PER_REQUEST
    || body.seeds.some((seed) => !Number.isSafeInteger(seed) || (seed as number) < 0 || (seed as number) > LAB_MAX_SEED)
  ) {
    invalidRequest(`seeds must be 1 to ${LAB_MAX_SEEDS_PER_REQUEST} whole numbers between 0 and ${LAB_MAX_SEED}.`);
  }
  if (new Set(body.seeds).size !== body.seeds.length) invalidRequest("Each seed may appear once.");
  const parentRunId = body.parentRunId === undefined || body.parentRunId === null ? null : body.parentRunId;
  if (parentRunId !== null && (typeof parentRunId !== "string" || !UUID.test(parentRunId))) {
    invalidRequest("parentRunId must be a Run id.");
  }
  const variedKnob = body.variedKnob === undefined || body.variedKnob === null ? null : body.variedKnob;
  if (variedKnob !== null && (typeof variedKnob !== "string" || !KNOB.test(variedKnob))) invalidRequest("variedKnob must name one knob.");
  if ((parentRunId === null) !== (variedKnob === null)) {
    invalidRequest("Change one thing needs both the Run it varies and the one knob that changed; Reproduce has its own command.");
  }
  let earlyFaceObservation: EarlyFaceObservationPolicy | undefined;
  if (Object.hasOwn(body, "earlyFaceObservation")) {
    try { earlyFaceObservation = parseEarlyFaceObservationPolicy(body.earlyFaceObservation); }
    catch (error) { invalidRequest(error instanceof Error ? error.message : String(error)); }
  }
  return Object.freeze({
    ...(earlyFaceObservation === undefined ? {} : { earlyFaceObservation }),
    mode: body.mode,
    packageId: body.packageId,
    expectedRevision: body.expectedRevision,
    prompt,
    negativePrompt,
    inputs: Object.freeze([...(body.inputs as string[])]),
    slotValues: Object.freeze({ ...(record(body.slotValues) ?? {}) }),
    seeds: Object.freeze([...(body.seeds as number[])]),
    parentRunId: parentRunId as string | null,
    variedKnob: variedKnob as string | null,
  });
}

function invalidSource(message: string): never {
  throw new LabRunContractError("invalid-source", `Lab Run source: ${message}`);
}

/** Parse a stored source snapshot strictly: exact keys, exact types. */
export function parseLabRunSourceSnapshot(value: unknown): LabRunSourceSnapshot {
  const source = record(structuredClone(value));
  if (!source || (source.version !== 1 && source.version !== 2) || source.kind !== "lab-run"
    || !exactKeys(source, source.version === 2 ? [...SOURCE_KEYS, "earlyFaceObservation"] : SOURCE_KEYS)) invalidSource("unexpected shape.");
  let observation: { readonly version: 1 } | { readonly version: 2; readonly earlyFaceObservation: EarlyFaceObservationPolicy } = { version: 1 };
  if (source.version === 2) {
    try { observation = { version: 2, earlyFaceObservation: parseEarlyFaceObservationPolicy(source.earlyFaceObservation) }; }
    catch (error) { invalidSource(error instanceof Error ? error.message : String(error)); }
  }
  if (typeof source.runId !== "string" || !UUID.test(source.runId)) invalidSource("runId must be a Run id.");
  if (!isLabModeId(source.mode)) invalidSource("unknown mode.");
  if (typeof source.packageId !== "string" || typeof source.expectedRevision !== "string") invalidSource("package identity is malformed.");
  if (typeof source.prompt !== "string" || (source.prompt.trim().length === 0 && !LAB_MODES[source.mode as LabModeId].promptOptional)) {
    invalidSource("prompt is missing.");
  }
  if (source.negativePrompt !== null && typeof source.negativePrompt !== "string") invalidSource("negative is malformed.");
  if (!Array.isArray(source.inputs)) invalidSource("inputs are malformed.");
  const inputs = (source.inputs as unknown[]).map((candidate, index) => {
    const input = record(candidate);
    if (
      !input || !exactKeys(input, ["ordinal", "sha256", "byteLength", "extension", "mediaKind"])
      || input.ordinal !== index
      || typeof input.sha256 !== "string" || !SHA256.test(input.sha256)
      || !Number.isSafeInteger(input.byteLength) || (input.byteLength as number) <= 0
      || typeof input.extension !== "string" || !EXTENSION.test(input.extension)
      || typeof input.mediaKind !== "string"
    ) invalidSource(`input ${index + 1} is malformed.`);
    return Object.freeze({
      ordinal: index,
      sha256: input!.sha256 as string,
      byteLength: input!.byteLength as number,
      extension: input!.extension as string,
      mediaKind: input!.mediaKind as string,
    });
  });
  const slotValues = record(source.slotValues);
  if (!slotValues || Object.entries(slotValues).some(([id, entry]) =>
    !((typeof entry === "number" && Number.isFinite(entry)) || (typeof entry === "string" && entry.length > 0 && entry.length <= attentionSlotStringLimit(source.packageId as string, id))))) {
    invalidSource("slot values are malformed.");
  }
  if (isLabAttentionPackageId(source.packageId)) {
    try { parseLabAttentionSelections(source.prompt as string, slotValues!); }
    catch (error) { invalidSource(error instanceof Error ? error.message : String(error)); }
  }
  if (!Number.isSafeInteger(source.seed) || (source.seed as number) < 0 || (source.seed as number) > LAB_MAX_SEED) invalidSource("seed is malformed.");
  const lineageOk = source.parentRunId === null
    ? source.relation === null && source.variedKnob === null
    : typeof source.parentRunId === "string" && UUID.test(source.parentRunId)
      && ((source.relation === "retry-of" && source.variedKnob === null)
        || (source.relation === "variant-of" && typeof source.variedKnob === "string" && KNOB.test(source.variedKnob)));
  if (!lineageOk) invalidSource("lineage is malformed.");
  return Object.freeze({
    ...observation,
    kind: "lab-run",
    runId: source!.runId as string,
    mode: source!.mode as LabModeId,
    packageId: source!.packageId as string,
    expectedRevision: source!.expectedRevision as string,
    prompt: source!.prompt as string,
    negativePrompt: source!.negativePrompt as string | null,
    inputs: Object.freeze(inputs),
    slotValues: Object.freeze({ ...(slotValues as Record<string, LabSlotValue>) }),
    seed: source!.seed as number,
    parentRunId: source!.parentRunId as string | null,
    relation: source!.relation as LabRunRelation | null,
    variedKnob: source!.variedKnob as string | null,
  });
}

export function labRunSourceSha256(source: LabRunSourceSnapshot): string {
  return stableJsonSha256(source);
}

export { labRunOutputPrefix, labRunInputPlans, labRunBindings } from "./lab-run-bindings";

/**
 * Resolve the package for a source, refusing BY NAME when the catalog has
 * moved: a Run admitted at one revision never executes on another, and the
 * Lab never swaps a package, a revision or a precision.
 */
export function labRunBindingFor(source: LabRunSourceSnapshot): LabPackageBinding {
  const resolved = labPackageBinding(source.mode, source.packageId);
  if ("refusal" in resolved) throw new LabRunContractError("invalid-source", resolved.refusal);
  if (resolved.binding.revisionId !== source.expectedRevision) {
    throw new LabRunContractError(
      "invalid-source",
      `The package ${source.packageId} is now pinned at ${resolved.binding.revisionId}; this Run asks for ${source.expectedRevision}, which is retired. The Lab never substitutes a revision.`,
    );
  }
  return resolved.binding;
}

/**
 * THE MODEL MANIFEST THIS RUN LOADS. The catalog's, or, on a package with an
 * adapter slot (the adapter-capable forks, 2026-09-28), the catalog's plus one
 * row for the registered adapter the source binds, composed exactly as
 * compile composes it (lib/comfy/workflow-adapter-overlay.ts), so the
 * payload's manifest is the compilation's and the worker re-hashes the
 * adapter with every other file. Refused by name when the adapter is not
 * registered, is revoked, or is another family's.
 */
export function labRunModelManifest(source: Pick<LabRunSourceSnapshot, "slotValues">, binding: LabPackageBinding): WorkflowModelDependencyManifest {
  if (binding.adapterSlots.length === 0) return binding.modelManifest;
  try {
    return composeAdapterModelManifest({
      baseManifest: binding.modelManifest,
      adapterSlots: binding.adapterSlots,
      values: new Map(Object.entries(source.slotValues)),
      resolve: (sha256) => {
        const adapter = readAdapter(sha256);
        return adapter ? { sha256: adapter.sha256, byteLength: adapter.byteLength, state: adapter.state, engineFamily: adapter.engineFamily } : null;
      },
    });
  } catch (error) {
    if (error instanceof WorkflowAdapterOverlayError) throw new LabRunContractError("invalid-source", error.message);
    throw error;
  }
}

function exactLabRunPayload(source: LabRunSourceSnapshot, binding: LabPackageBinding) {
  const bindings = labRunBindings(source, binding);
  return {
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    evidenceEpoch: LAB_RUN_EVIDENCE_EPOCH,
    resource: {
      type: LAB_RUN_RESOURCE_TYPE,
      id: source.runId,
      sourceSnapshot: source,
      sourceSha256: labRunSourceSha256(source),
    },
    /* What the artist asked for, as they asked it: the words, the input digests, the knobs. */
    intent: {
      ...(source.version === 2 ? { earlyFaceObservation: source.earlyFaceObservation } : {}),
      mode: source.mode,
      packageId: source.packageId,
      expectedRevision: source.expectedRevision,
      prompt: source.prompt,
      promptSha256: sha256Hex(source.prompt),
      negativePrompt: source.negativePrompt,
      inputs: source.inputs.map((input) => input.sha256),
      slotValues: source.slotValues,
      seed: source.seed,
      parentRunId: source.parentRunId,
      relation: source.relation,
      variedKnob: source.variedKnob,
    },
    recipe: { id: LAB_RUN_RECIPE_ID, version: LAB_RUN_RECIPE_VERSION },
    package: { artifactId: binding.packageId, expectedRevisionId: source.expectedRevision },
    bindings,
    engine: binding.guardianEngine,
    output: { role: binding.output.role, mediaKind: binding.output.mediaKind, cardinality: "one" as const },
    modelManifest: labRunModelManifest(source, binding),
  };
}

/** Rebuild the payload from its own source and require byte equality. */
export function assertLabRunPayload(value: unknown): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    /* The contract's own reason is for the server log: a malformed payload is an internal fault, not the artist's (P0 #18). */
    console.error("A Lab Run payload failed its contract", error);
    throw new LabRunContractError("invalid-payload", "The Lab Run payload is malformed.");
  }
  if (payload.resource.type !== LAB_RUN_RESOURCE_TYPE) {
    throw new LabRunContractError("invalid-payload", "The payload is not a Lab Run.");
  }
  const source = parseLabRunSourceSnapshot(payload.resource.sourceSnapshot);
  const binding = labRunBindingFor(source);
  if (stableJsonSha256(payload) !== stableJsonSha256(exactLabRunPayload(source, binding))) {
    throw new LabRunContractError(
      "invalid-payload",
      "The Lab Run payload differs from what its own source binds: the prompt, the inputs, the slots or the package moved.",
    );
  }
  return payload;
}

export function createLabRunPayload(source: LabRunSourceSnapshot): WorkflowPackageJobPayload {
  const parsed = parseLabRunSourceSnapshot(source);
  return assertLabRunPayload(exactLabRunPayload(parsed, labRunBindingFor(parsed)));
}

/** The source snapshot a payload carries, parsed. */
export function labRunSourceOf(payload: WorkflowPackageJobPayload): LabRunSourceSnapshot {
  return parseLabRunSourceSnapshot(payload.resource.sourceSnapshot);
}

/** One slot a stored Run bound differently from what today's code binds for the same source. */
export interface LabRunBindingDrift {
  readonly slotId: string;
  /** What the Run bound when it was admitted, or null when it bound nothing there. */
  readonly was: string | null;
  /** What the same source binds now, or null when it would bind nothing there. */
  readonly now: string | null;
}

function bindingText(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * WOULD THIS RUN'S OWN RECIPE STILL BIND WHAT IT BOUND? (2026-09-26)
 *
 * A Lab Run's source snapshot holds the artist's values, and the slots the
 * Lab DERIVES from them (the keyframe resize is max(1536, width, height)) are
 * recomputed at every boundary rather than stored. So a Run admitted before
 * a derivation or its floor changed carries bindings that today's code would
 * not produce from the same source, and a Reproduce, a "change one thing" or
 * a ladder's control built by rebuilding that source would run a different
 * graph while calling itself the same recipe. This rebuilds the Run's own
 * payload from its own source with today's code and lists, by slot, every
 * binding that differs from the one the Run actually bound. The output
 * prefix and the input selectors are the Run's own names and rebuild
 * identically; anything else listed is a setting that moved. Empty: today's
 * code binds exactly what the Run bound.
 */
export function labRunBindingDrift(payload: WorkflowPackageJobPayload): readonly LabRunBindingDrift[] {
  const source = labRunSourceOf(payload);
  const rebuilt = exactLabRunPayload(source, labRunBindingFor(source));
  const stored = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  const now = new Map(rebuilt.bindings.map((binding) => [binding.slotId, binding.value]));
  const drift: LabRunBindingDrift[] = [];
  for (const slotId of [...new Set([...stored.keys(), ...now.keys()])].sort()) {
    const was = stored.has(slotId) ? bindingText(stored.get(slotId)) : null;
    const next = now.has(slotId) ? bindingText(now.get(slotId)) : null;
    if (was !== next) drift.push(Object.freeze({ slotId, was, now: next }));
  }
  return Object.freeze(drift);
}

/** The drift in words: "referenceLongestSide was 1536, would now bind 1920". */
export function labRunBindingDriftText(drift: readonly LabRunBindingDrift[]): string {
  return drift.map((entry) => `${entry.slotId} was ${entry.was ?? "unbound"}, would now bind ${entry.now ?? "nothing"}`).join("; ");
}

/**
 * Which knobs differ between two Lab sources, by name. "Change one thing" is
 * admitted only when exactly one does, and that one is the knob it claims;
 * the lineage edge is then labelled with a fact rather than a hope.
 */
export function labRunKnobDifferences(
  parent: Pick<LabRunSourceSnapshot, "mode" | "packageId" | "prompt" | "negativePrompt" | "inputs" | "slotValues" | "seed" | "earlyFaceObservation">,
  child: Pick<LabRunSourceSnapshot, "mode" | "packageId" | "prompt" | "negativePrompt" | "inputs" | "slotValues" | "seed" | "earlyFaceObservation">,
): readonly string[] {
  const knobs: string[] = [];
  if (parent.mode !== child.mode) knobs.push("mode");
  if (parent.packageId !== child.packageId) knobs.push("package");
  if (parent.prompt !== child.prompt) knobs.push("prompt");
  if ((parent.negativePrompt ?? "") !== (child.negativePrompt ?? "")) knobs.push("negativePrompt");
  if (parent.seed !== child.seed) knobs.push("seed");
  if (stableJsonSha256(parent.earlyFaceObservation ?? null) !== stableJsonSha256(child.earlyFaceObservation ?? null)) knobs.push("earlyFaceObservation");
  const slotIds = new Set([...Object.keys(parent.slotValues), ...Object.keys(child.slotValues)]);
  for (const id of [...slotIds].sort()) {
    if (parent.slotValues[id] !== child.slotValues[id]) knobs.push(`slot:${id}`);
  }
  if (parent.inputs.length !== child.inputs.length) {
    knobs.push("inputs");
  } else {
    parent.inputs.forEach((input, index) => {
      if (input.sha256 !== child.inputs[index].sha256) knobs.push(`input:${index + 1}`);
    });
  }
  return knobs;
}

/** Library identity: `__library__`, no Shot, no stage, and the Run is its own resource. */
export function assertLabRunIdentity(
  payload: WorkflowPackageJobPayload,
  run: { readonly id: string; readonly projectId: string; readonly shotId: string | null; readonly stage: string | null; readonly resourceType: string; readonly resourceId: string },
): void {
  if (
    run.resourceType !== LAB_RUN_RESOURCE_TYPE
    || payload.resource.type !== LAB_RUN_RESOURCE_TYPE
    || run.projectId !== "__library__"
    || run.shotId !== null
    || run.stage !== null
    || run.resourceId !== run.id
    || payload.resource.id !== run.id
  ) {
    throw new Error("Workflow Package lab-run Run must use exact library scope and be its own resource.");
  }
}
