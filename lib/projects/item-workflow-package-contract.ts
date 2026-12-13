import "server-only";

import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  Z_IMAGE_TURBO_PACKAGE_SHA256,
} from "@/lib/comfy/z-image-turbo";
import {
  Z_IMAGE_TURBO_WORDS_STILL,
  wordsStillPackageForRecipe,
  wordsStillPackageOn,
  wordsStillRecipeId,
  type WordsStillPackage,
} from "@/lib/comfy/words-still-package";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import {
  WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION,
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  itemRenderSourceSha256,
  itemRenderSourceSnapshot,
} from "@/lib/projects/item-store";
import type { ItemRenderSourceSnapshot } from "@/lib/projects/types";

export const ITEM_REFERENCE_EVIDENCE_EPOCH =
  "generation-receipt-v1:2026-07-13";
import {
  ITEM_REFERENCE_DEFAULT_HEIGHT,
  ITEM_REFERENCE_DEFAULT_WIDTH,
  ITEM_REFERENCE_MAX_DIMENSION,
  ITEM_REFERENCE_MAX_PIXELS,
  ITEM_REFERENCE_MAX_PROMPT_LENGTH,
  ITEM_REFERENCE_MAX_SEED,
  ITEM_REFERENCE_MIN_DIMENSION,
  ITEM_REFERENCE_RECIPE_ID,
  ITEM_REFERENCE_RECIPE_VERSION,
} from "./item-reference-recipe";

/* The Recipe's declared limits are one client-safe module; this contract enforces and re-exports them. */
export {
  ITEM_REFERENCE_DEFAULT_HEIGHT,
  ITEM_REFERENCE_DEFAULT_WIDTH,
  ITEM_REFERENCE_MAX_DIMENSION,
  ITEM_REFERENCE_MAX_PIXELS,
  ITEM_REFERENCE_MAX_PROMPT_LENGTH,
  ITEM_REFERENCE_MAX_SEED,
  ITEM_REFERENCE_MIN_DIMENSION,
  ITEM_REFERENCE_RECIPE_ID,
  ITEM_REFERENCE_RECIPE_VERSION,
};
export const ITEM_REFERENCE_PACKAGE_ID = "z-image-turbo";
export const ITEM_REFERENCE_PACKAGE_SHA256 = Z_IMAGE_TURBO_PACKAGE_SHA256;
export const ITEM_REFERENCE_PACKAGE_REVISION =
  `${ITEM_REFERENCE_PACKAGE_ID}@sha256:${ITEM_REFERENCE_PACKAGE_SHA256}`;
export const ITEM_REFERENCE_OUTPUT_ROLE = "generated-image";

const REQUEST_KEYS = ["height", "prompt", "seed", "width"] as const;
const REQUEST_KEY_SET = new Set<string>(REQUEST_KEYS);
const BINDING_IDS = ["prompt", "seed", "width", "height", "outputPrefix"] as const;
const SAFE_ITEM_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export interface ItemWorkflowPackageIntent {
  readonly prompt: string | null;
  readonly seed: number | null;
  readonly width: number | null;
  readonly height: number | null;
}

export class ItemWorkflowPackageContractError extends Error {
  readonly code:
    | "invalid-request"
    | "invalid-source"
    | "invalid-payload";

  constructor(
    code: ItemWorkflowPackageContractError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ItemWorkflowPackageContractError";
    this.code = code;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function own(value: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function assertPrompt(
  value: unknown,
  label: string,
  code: ItemWorkflowPackageContractError["code"] = "invalid-request",
): asserts value is string {
  if (
    typeof value !== "string"
    || value.trim().length === 0
    || value.length > ITEM_REFERENCE_MAX_PROMPT_LENGTH
  ) {
    throw new ItemWorkflowPackageContractError(
      code,
      `${label} must be a non-blank string of at most ${ITEM_REFERENCE_MAX_PROMPT_LENGTH} characters.`,
    );
  }
}

function validSeed(value: unknown): value is number {
  return (
    Number.isSafeInteger(value)
    && (value as number) >= 0
    && (value as number) <= ITEM_REFERENCE_MAX_SEED
  );
}

function validDimension(value: unknown): value is number {
  return (
    Number.isSafeInteger(value)
    && (value as number) >= ITEM_REFERENCE_MIN_DIMENSION
    && (value as number) <= ITEM_REFERENCE_MAX_DIMENSION
    && (value as number) % 32 === 0
  );
}

function assertDimensions(
  width: unknown,
  height: unknown,
  label: string,
  code: ItemWorkflowPackageContractError["code"] = "invalid-request",
): asserts width is number {
  if (
    !validDimension(width)
    || !validDimension(height)
    || width * height > ITEM_REFERENCE_MAX_PIXELS
  ) {
    throw new ItemWorkflowPackageContractError(
      code,
      `${label} must be multiples of 32 from ${ITEM_REFERENCE_MIN_DIMENSION} to ${ITEM_REFERENCE_MAX_DIMENSION}, with at most ${ITEM_REFERENCE_MAX_PIXELS} pixels.`,
    );
  }
}

/**
 * Parse the route's deliberately narrow request contract. Empty request bytes
 * mean "use the Recipe defaults"; malformed or silently ignored controls are
 * rejected so the operator never believes an undeclared setting was applied.
 */
export function parseItemWorkflowPackageRequest(
  rawBody: string,
): ItemWorkflowPackageIntent {
  if (typeof rawBody !== "string") {
    throw new ItemWorkflowPackageContractError(
      "invalid-request",
      "The item reference request body must be JSON.",
    );
  }

  let value: unknown = {};
  if (rawBody.trim().length > 0) {
    try {
      value = JSON.parse(rawBody) as unknown;
    } catch (error) {
      throw new ItemWorkflowPackageContractError(
        "invalid-request",
        "The item reference request body is not valid JSON.",
        { cause: error },
      );
    }
  }
  const body = record(value);
  if (!body) {
    throw new ItemWorkflowPackageContractError(
      "invalid-request",
      "The item reference request body must be a JSON object.",
    );
  }
  const unknown = Object.keys(body).filter((key) => !REQUEST_KEY_SET.has(key));
  if (unknown.length > 0) {
    throw new ItemWorkflowPackageContractError(
      "invalid-request",
      `Unsupported item reference setting${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}.`,
    );
  }

  const hasPrompt = own(body, "prompt");
  const prompt = hasPrompt ? body.prompt : null;
  if (hasPrompt) assertPrompt(prompt, "prompt");

  const hasSeed = own(body, "seed");
  const seed = hasSeed ? body.seed : null;
  if (hasSeed && !validSeed(seed)) {
    throw new ItemWorkflowPackageContractError(
      "invalid-request",
      `seed must be an integer from 0 to ${ITEM_REFERENCE_MAX_SEED}.`,
    );
  }

  const hasWidth = own(body, "width");
  const hasHeight = own(body, "height");
  if (hasWidth !== hasHeight) {
    throw new ItemWorkflowPackageContractError(
      "invalid-request",
      "width and height must be supplied together.",
    );
  }
  const width = hasWidth ? body.width : null;
  const height = hasHeight ? body.height : null;
  if (hasWidth) {
    assertDimensions(width, height, "width and height");
  }

  return Object.freeze({
    prompt: prompt as string | null,
    seed: seed as number | null,
    width: width as number | null,
    height: height as number | null,
  });
}

export function itemReferenceOutputPrefix(itemId: string): string {
  if (!SAFE_ITEM_TOKEN.test(itemId)) {
    throw new ItemWorkflowPackageContractError(
      "invalid-source",
      "The stored item id is not safe for a ComfyUI output prefix.",
    );
  }
  return `item-library/${itemId}`;
}

function exactObjectKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length
    && actual.every((key, index) => key === sortedExpected[index])
  );
}

function parsedSourceSnapshot(
  payload: WorkflowPackageJobPayload,
): ItemRenderSourceSnapshot {
  const source = record(payload.resource.sourceSnapshot);
  if (
    !source
    || !exactObjectKeys(source, ["id", "type", "name", "description"])
    || typeof source.id !== "string"
    || typeof source.type !== "string"
    || typeof source.name !== "string"
    || typeof source.description !== "string"
    || source.id !== payload.resource.id
  ) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package source snapshot is malformed or cites another item.",
    );
  }
  return itemRenderSourceSnapshot({
    id: source.id,
    type: source.type,
    name: source.name,
    description: source.description,
  });
}

function bindingMap(
  bindings: readonly WorkflowPackageBinding[],
): Map<string, unknown> {
  const ids = bindings.map((binding) => binding.slotId);
  if (
    ids.length !== BINDING_IDS.length
    || BINDING_IDS.some((slotId) => !ids.includes(slotId))
  ) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package must bind exactly prompt, seed, width, height, and outputPrefix.",
    );
  }
  return new Map(bindings.map((binding) => [binding.slotId, binding.value]));
}

/** Validate every item Recipe cross-link at the immutable payload boundary. */
function assertItemWorkflowPackagePayloadWithReadPolicy(
  value: unknown,
  allowLegacyRead: boolean,
): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package payload is malformed.",
      { cause: error },
    );
  }

  // The package is the Recipe's: Z-Image for item-reference, klein base for its
  // -klein twin (the DGX Spark's, 2026-09-28), read from the payload.
  const variant = wordsStillPackageForRecipe(ITEM_REFERENCE_RECIPE_ID, payload.recipe.id);
  if (
    !variant
    || !(
      payload.contractVersion === WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
      && payload.modelManifest.manifestSha256 === variant.modelManifest.manifestSha256
      || allowLegacyRead
        && variant === Z_IMAGE_TURBO_WORDS_STILL
        && payload.contractVersion === WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION
    )
    || payload.evidenceEpoch !== ITEM_REFERENCE_EVIDENCE_EPOCH
    || payload.resource.type !== "item"
    || payload.recipe.version !== ITEM_REFERENCE_RECIPE_VERSION
    || payload.package.artifactId !== variant.packageId
    || payload.package.expectedRevisionId !== variant.packageRevision
    || payload.engine !== "z-image"
    || payload.output.role !== ITEM_REFERENCE_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package Recipe, revision, engine, or output identity is unsupported.",
    );
  }

  const source = parsedSourceSnapshot(payload);
  if (itemRenderSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package source snapshot does not match its SHA-256.",
    );
  }

  const intent = record(payload.intent);
  if (!intent || !exactObjectKeys(intent, REQUEST_KEYS)) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package intent must contain exactly prompt, seed, width, and height.",
    );
  }
  if (intent.prompt !== null) {
    assertPrompt(intent.prompt, "intent.prompt", "invalid-payload");
  }
  if (intent.seed !== null && !validSeed(intent.seed)) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package intent seed is invalid.",
    );
  }
  if ((intent.width === null) !== (intent.height === null)) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package intent dimensions must be both omitted or both explicit.",
    );
  }
  if (intent.width !== null || intent.height !== null) {
    assertDimensions(
      intent.width,
      intent.height,
      "intent dimensions",
      "invalid-payload",
    );
  }

  const bindings = bindingMap(payload.bindings);
  const prompt = bindings.get("prompt");
  assertPrompt(prompt, "prompt binding", "invalid-payload");
  if (prompt !== (intent.prompt ?? source.description)) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package prompt binding differs from exact user/source intent.",
    );
  }
  const seed = bindings.get("seed");
  if (!validSeed(seed) || (intent.seed !== null && seed !== intent.seed)) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package seed binding differs from intent or policy.",
    );
  }
  const width = bindings.get("width");
  const height = bindings.get("height");
  assertDimensions(width, height, "bound dimensions", "invalid-payload");
  const expectedWidth = intent.width ?? ITEM_REFERENCE_DEFAULT_WIDTH;
  const expectedHeight = intent.height ?? ITEM_REFERENCE_DEFAULT_HEIGHT;
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package dimensions differ from exact intent/defaults.",
    );
  }
  if (bindings.get("outputPrefix") !== itemReferenceOutputPrefix(source.id)) {
    throw new ItemWorkflowPackageContractError(
      "invalid-payload",
      "The item Workflow Package output prefix is not the exact Recipe-owned prefix.",
    );
  }
  return payload;
}

/** Strict authority for every new admission and execution path. */
export function assertItemWorkflowPackagePayload(
  value: unknown,
): WorkflowPackageJobPayload {
  return assertItemWorkflowPackagePayloadWithReadPolicy(value, false);
}

/** Read-only projection of historical v1 evidence; never execution authority. */
export function projectItemWorkflowPackagePayload(
  value: unknown,
): WorkflowPackageJobPayload {
  return assertItemWorkflowPackagePayloadWithReadPolicy(value, true);
}

export interface CreateItemWorkflowPackagePayloadInput {
  readonly source: ItemRenderSourceSnapshot;
  readonly intent: ItemWorkflowPackageIntent;
  readonly generatedSeed: number;
  /** The words-only package: this machine's (klein base on the DGX Spark, Z-Image elsewhere) unless named. */
  readonly wordsStill?: WordsStillPackage;
}

/** Resolve Recipe defaults once, then immediately validate the durable payload. */
export function createItemWorkflowPackagePayload(
  input: CreateItemWorkflowPackagePayloadInput,
): WorkflowPackageJobPayload {
  const source = itemRenderSourceSnapshot(input.source);
  const prompt = input.intent.prompt ?? source.description;
  const seed = input.intent.seed ?? input.generatedSeed;
  const width = input.intent.width ?? ITEM_REFERENCE_DEFAULT_WIDTH;
  const height = input.intent.height ?? ITEM_REFERENCE_DEFAULT_HEIGHT;
  const bindings: WorkflowPackageBinding[] = [
    { slotId: "prompt", value: prompt },
    { slotId: "seed", value: seed },
    { slotId: "width", value: width },
    { slotId: "height", value: height },
    { slotId: "outputPrefix", value: itemReferenceOutputPrefix(source.id) },
  ];
  const wordsStill = input.wordsStill ?? wordsStillPackageOn(currentRuntimePolicy().id);
  return assertItemWorkflowPackagePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: wordsStill.modelManifest,
    evidenceEpoch: ITEM_REFERENCE_EVIDENCE_EPOCH,
    resource: {
      type: "item",
      id: source.id,
      sourceSnapshot: source,
      sourceSha256: itemRenderSourceSha256(source),
    },
    intent: {
      prompt: input.intent.prompt,
      seed: input.intent.seed,
      width: input.intent.width,
      height: input.intent.height,
    },
    recipe: {
      id: wordsStillRecipeId(ITEM_REFERENCE_RECIPE_ID, wordsStill),
      version: ITEM_REFERENCE_RECIPE_VERSION,
    },
    package: {
      artifactId: wordsStill.packageId,
      expectedRevisionId: wordsStill.packageRevision,
    },
    bindings,
    engine: "z-image",
    output: {
      role: ITEM_REFERENCE_OUTPUT_ROLE,
      mediaKind: "image",
      cardinality: "one",
    },
  });
}
