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
  locationEstablishingSourceSha256,
  locationEstablishingSourceSnapshot,
} from "@/lib/projects/location-store";
import {
  compileLocationEstablishingPrompt,
  LOCATION_ESTABLISHING_DEFAULT_HEIGHT,
  LOCATION_ESTABLISHING_DEFAULT_WIDTH,
  LOCATION_ESTABLISHING_MAX_DIMENSION,
  LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH,
  LOCATION_ESTABLISHING_MAX_PIXELS,
  LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH,
  LOCATION_ESTABLISHING_MAX_SEED,
  LOCATION_ESTABLISHING_MIN_DIMENSION,
  LOCATION_ESTABLISHING_OUTPUT_ROLE,
  LOCATION_ESTABLISHING_PROMPT_POLICY,
  LOCATION_ESTABLISHING_RECIPE_ID,
  LOCATION_ESTABLISHING_RECIPE_VERSION,
} from "@/lib/projects/location-establishing-recipe";
import type {
  LocationConfig,
  LocationEstablishingSourceSnapshot,
} from "@/lib/projects/types";

export {
  compileLocationEstablishingPrompt,
  LOCATION_ESTABLISHING_DEFAULT_HEIGHT,
  LOCATION_ESTABLISHING_DEFAULT_WIDTH,
  LOCATION_ESTABLISHING_MAX_DIMENSION,
  LOCATION_ESTABLISHING_MAX_DESCRIPTION_LENGTH,
  LOCATION_ESTABLISHING_MAX_PIXELS,
  LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH,
  LOCATION_ESTABLISHING_MAX_SEED,
  LOCATION_ESTABLISHING_MIN_DIMENSION,
  LOCATION_ESTABLISHING_OUTPUT_ROLE,
  LOCATION_ESTABLISHING_PROMPT_POLICY,
  LOCATION_ESTABLISHING_RECIPE_ID,
  LOCATION_ESTABLISHING_RECIPE_VERSION,
  locationEstablishingSourceSha256,
  locationEstablishingSourceSnapshot,
};
export type { LocationEstablishingSourceSnapshot };

export const LOCATION_ESTABLISHING_EVIDENCE_EPOCH =
  "generation-receipt-v1:2026-07-13";
export const LOCATION_ESTABLISHING_PACKAGE_ID = "z-image-turbo";
export const LOCATION_ESTABLISHING_PACKAGE_SHA256 = Z_IMAGE_TURBO_PACKAGE_SHA256;
export const LOCATION_ESTABLISHING_PACKAGE_REVISION =
  `${LOCATION_ESTABLISHING_PACKAGE_ID}@sha256:${LOCATION_ESTABLISHING_PACKAGE_SHA256}`;

const REQUEST_KEYS = ["height", "prompt", "seed", "width"] as const;
const REQUEST_KEY_SET = new Set<string>(REQUEST_KEYS);
const BINDING_IDS = ["prompt", "seed", "width", "height", "outputPrefix"] as const;
const LOCATION_CONFIG_KEYS = [
  "place",
  "timeOfDay",
  "weather",
  "lighting",
  "mood",
  "palette",
  "elements",
] as const satisfies readonly (keyof LocationConfig)[];
const LOCATION_CONFIG_KEY_SET = new Set<string>(LOCATION_CONFIG_KEYS);
const SAFE_LOCATION_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export interface LocationEstablishingWorkflowPackageIntent {
  readonly prompt: string | null;
  readonly seed: number | null;
  readonly width: number | null;
  readonly height: number | null;
}

export class LocationEstablishingWorkflowPackageContractError extends Error {
  readonly code:
    | "invalid-request"
    | "invalid-source"
    | "invalid-payload";

  constructor(
    code: LocationEstablishingWorkflowPackageContractError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "LocationEstablishingWorkflowPackageContractError";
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
  code: LocationEstablishingWorkflowPackageContractError["code"] = "invalid-request",
): asserts value is string {
  if (
    typeof value !== "string"
    || value.trim().length === 0
    || value.length > LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH
  ) {
    throw new LocationEstablishingWorkflowPackageContractError(
      code,
      `${label} must be a non-blank string of at most ${LOCATION_ESTABLISHING_MAX_PROMPT_LENGTH} characters.`,
    );
  }
}

function validSeed(value: unknown): value is number {
  return (
    Number.isSafeInteger(value)
    && (value as number) >= 0
    && (value as number) <= LOCATION_ESTABLISHING_MAX_SEED
  );
}

function validDimension(value: unknown): value is number {
  return (
    Number.isSafeInteger(value)
    && (value as number) >= LOCATION_ESTABLISHING_MIN_DIMENSION
    && (value as number) <= LOCATION_ESTABLISHING_MAX_DIMENSION
    && (value as number) % 32 === 0
  );
}

function assertDimensions(
  width: unknown,
  height: unknown,
  label: string,
  code: LocationEstablishingWorkflowPackageContractError["code"] = "invalid-request",
): asserts width is number {
  if (
    !validDimension(width)
    || !validDimension(height)
    || width * height > LOCATION_ESTABLISHING_MAX_PIXELS
  ) {
    throw new LocationEstablishingWorkflowPackageContractError(
      code,
      `${label} must be multiples of 32 from ${LOCATION_ESTABLISHING_MIN_DIMENSION} to ${LOCATION_ESTABLISHING_MAX_DIMENSION}, with at most ${LOCATION_ESTABLISHING_MAX_PIXELS} pixels.`,
    );
  }
}

/**
 * Parse the future route's deliberately narrow request contract. Empty bytes
 * select Recipe defaults. Unknown or malformed controls fail rather than being
 * ignored, so the submitted settings and the operator's intent cannot diverge.
 */
export function parseLocationEstablishingWorkflowPackageRequest(
  rawBody: string,
): LocationEstablishingWorkflowPackageIntent {
  if (typeof rawBody !== "string") {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-request",
      "The location establishing request body must be JSON.",
    );
  }

  let value: unknown = {};
  if (rawBody.trim().length > 0) {
    try {
      value = JSON.parse(rawBody) as unknown;
    } catch (error) {
      throw new LocationEstablishingWorkflowPackageContractError(
        "invalid-request",
        "The location establishing request body is not valid JSON.",
        { cause: error },
      );
    }
  }
  const body = record(value);
  if (!body) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-request",
      "The location establishing request body must be a JSON object.",
    );
  }
  const unknown = Object.keys(body).filter((key) => !REQUEST_KEY_SET.has(key));
  if (unknown.length > 0) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-request",
      `Unsupported location establishing setting${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}.`,
    );
  }

  const hasPrompt = own(body, "prompt");
  const prompt = hasPrompt ? body.prompt : null;
  if (hasPrompt) assertPrompt(prompt, "prompt");

  const hasSeed = own(body, "seed");
  const seed = hasSeed ? body.seed : null;
  if (hasSeed && !validSeed(seed)) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-request",
      `seed must be an integer from 0 to ${LOCATION_ESTABLISHING_MAX_SEED}.`,
    );
  }

  const hasWidth = own(body, "width");
  const hasHeight = own(body, "height");
  if (hasWidth !== hasHeight) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-request",
      "width and height must be supplied together.",
    );
  }
  const width = hasWidth ? body.width : null;
  const height = hasHeight ? body.height : null;
  if (hasWidth) assertDimensions(width, height, "width and height");

  return Object.freeze({
    prompt: prompt as string | null,
    seed: seed as number | null,
    width: width as number | null,
    height: height as number | null,
  });
}

export function locationEstablishingOutputPrefix(locationId: string): string {
  if (!SAFE_LOCATION_TOKEN.test(locationId)) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-source",
      "The stored location id is not safe for a ComfyUI output prefix.",
    );
  }
  return `location-library/${locationId}/establishing`;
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

function parsedLocationConfig(value: unknown): Readonly<LocationConfig> | null {
  if (value === null) return null;
  const config = record(value);
  if (!config) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing source config must be an object or null.",
    );
  }
  const unknown = Object.keys(config).filter((key) => !LOCATION_CONFIG_KEY_SET.has(key));
  if (unknown.length > 0 || Object.values(config).some((field) => typeof field !== "string")) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing source config contains unsupported fields or values.",
    );
  }
  const snapshot: LocationConfig = {};
  for (const key of LOCATION_CONFIG_KEYS) {
    if (own(config, key)) snapshot[key] = config[key] as string;
  }
  return Object.freeze(snapshot);
}

function parsedSourceSnapshot(
  payload: WorkflowPackageJobPayload,
): LocationEstablishingSourceSnapshot {
  const source = record(payload.resource.sourceSnapshot);
  if (
    !source
    || !exactObjectKeys(source, ["id", "name", "description", "config"])
    || typeof source.id !== "string"
    || typeof source.name !== "string"
    || source.name.trim().length === 0
    || typeof source.description !== "string"
    || source.id !== payload.resource.id
  ) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing source snapshot is malformed or cites another location.",
    );
  }
  assertPrompt(source.description, "source description", "invalid-payload");
  return locationEstablishingSourceSnapshot({
    id: source.id,
    name: source.name,
    description: source.description,
    config: parsedLocationConfig(source.config) ?? undefined,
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
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing Workflow Package must bind exactly prompt, seed, width, height, and outputPrefix.",
    );
  }
  return new Map(bindings.map((binding) => [binding.slotId, binding.value]));
}

/** Validate every Recipe/source/intent/binding cross-link at the payload boundary. */
function assertLocationEstablishingWorkflowPackagePayloadWithReadPolicy(
  value: unknown,
  allowLegacyRead: boolean,
): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing Workflow Package payload is malformed.",
      { cause: error },
    );
  }

  // The package is the Recipe's: Z-Image for location-establishing, klein base
  // for its -klein twin (the DGX Spark's, 2026-09-28), read from the payload.
  const variant = wordsStillPackageForRecipe(LOCATION_ESTABLISHING_RECIPE_ID, payload.recipe.id);
  if (
    !variant
    || !(
      payload.contractVersion === WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
      && payload.modelManifest.manifestSha256 === variant.modelManifest.manifestSha256
      || allowLegacyRead
        && variant === Z_IMAGE_TURBO_WORDS_STILL
        && payload.contractVersion === WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION
    )
    || payload.evidenceEpoch !== LOCATION_ESTABLISHING_EVIDENCE_EPOCH
    || payload.resource.type !== "location"
    || payload.recipe.version !== LOCATION_ESTABLISHING_RECIPE_VERSION
    || payload.package.artifactId !== variant.packageId
    || payload.package.expectedRevisionId !== variant.packageRevision
    || payload.engine !== "z-image"
    || payload.output.role !== LOCATION_ESTABLISHING_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing Recipe, revision, engine, or output identity is unsupported.",
    );
  }

  const source = parsedSourceSnapshot(payload);
  if (locationEstablishingSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing source snapshot does not match its SHA-256.",
    );
  }

  const intent = record(payload.intent);
  if (!intent || !exactObjectKeys(intent, REQUEST_KEYS)) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing intent must contain exactly prompt, seed, width, and height.",
    );
  }
  if (intent.prompt !== null) {
    assertPrompt(intent.prompt, "intent.prompt", "invalid-payload");
  }
  if (intent.seed !== null && !validSeed(intent.seed)) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing intent seed is invalid.",
    );
  }
  if ((intent.width === null) !== (intent.height === null)) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing intent dimensions must be both omitted or both explicit.",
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
  const expectedPrompt = intent.prompt ?? compileLocationEstablishingPrompt(source.description);
  if (prompt !== expectedPrompt) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing prompt binding differs from exact user/Recipe policy.",
    );
  }
  const seed = bindings.get("seed");
  if (!validSeed(seed) || (intent.seed !== null && seed !== intent.seed)) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing seed binding differs from intent or policy.",
    );
  }
  const width = bindings.get("width");
  const height = bindings.get("height");
  assertDimensions(width, height, "bound dimensions", "invalid-payload");
  const expectedWidth = intent.width ?? LOCATION_ESTABLISHING_DEFAULT_WIDTH;
  const expectedHeight = intent.height ?? LOCATION_ESTABLISHING_DEFAULT_HEIGHT;
  if (width !== expectedWidth || height !== expectedHeight) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing dimensions differ from exact intent/defaults.",
    );
  }
  if (bindings.get("outputPrefix") !== locationEstablishingOutputPrefix(source.id)) {
    throw new LocationEstablishingWorkflowPackageContractError(
      "invalid-payload",
      "The location establishing output prefix is not the exact Recipe-owned prefix.",
    );
  }
  return payload;
}

/** Strict authority for every new admission and execution path. */
export function assertLocationEstablishingWorkflowPackagePayload(
  value: unknown,
): WorkflowPackageJobPayload {
  return assertLocationEstablishingWorkflowPackagePayloadWithReadPolicy(
    value,
    false,
  );
}

/** Read-only projection of historical v1 evidence; never execution authority. */
export function projectLocationEstablishingWorkflowPackagePayload(
  value: unknown,
): WorkflowPackageJobPayload {
  return assertLocationEstablishingWorkflowPackagePayloadWithReadPolicy(
    value,
    true,
  );
}

export interface CreateLocationEstablishingWorkflowPackagePayloadInput {
  readonly source: LocationEstablishingSourceSnapshot;
  readonly intent: LocationEstablishingWorkflowPackageIntent;
  readonly generatedSeed: number;
  /** The words-only package: this machine's (klein base on the DGX Spark, Z-Image elsewhere) unless named. */
  readonly wordsStill?: WordsStillPackage;
}

/** Resolve Recipe defaults once, then immediately validate the durable payload. */
export function createLocationEstablishingWorkflowPackagePayload(
  input: CreateLocationEstablishingWorkflowPackagePayloadInput,
): WorkflowPackageJobPayload {
  const source = locationEstablishingSourceSnapshot({
    id: input.source.id,
    name: input.source.name,
    description: input.source.description,
    config: input.source.config ?? undefined,
  });
  const prompt = input.intent.prompt ?? compileLocationEstablishingPrompt(source.description);
  const seed = input.intent.seed ?? input.generatedSeed;
  const width = input.intent.width ?? LOCATION_ESTABLISHING_DEFAULT_WIDTH;
  const height = input.intent.height ?? LOCATION_ESTABLISHING_DEFAULT_HEIGHT;
  const bindings: WorkflowPackageBinding[] = [
    { slotId: "prompt", value: prompt },
    { slotId: "seed", value: seed },
    { slotId: "width", value: width },
    { slotId: "height", value: height },
    { slotId: "outputPrefix", value: locationEstablishingOutputPrefix(source.id) },
  ];
  const wordsStill = input.wordsStill ?? wordsStillPackageOn(currentRuntimePolicy().id);
  return assertLocationEstablishingWorkflowPackagePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: wordsStill.modelManifest,
    evidenceEpoch: LOCATION_ESTABLISHING_EVIDENCE_EPOCH,
    resource: {
      type: "location",
      id: source.id,
      sourceSnapshot: source,
      sourceSha256: locationEstablishingSourceSha256(source),
    },
    intent: {
      prompt: input.intent.prompt,
      seed: input.intent.seed,
      width: input.intent.width,
      height: input.intent.height,
    },
    recipe: {
      id: wordsStillRecipeId(LOCATION_ESTABLISHING_RECIPE_ID, wordsStill),
      version: LOCATION_ESTABLISHING_RECIPE_VERSION,
    },
    package: {
      artifactId: wordsStill.packageId,
      expectedRevisionId: wordsStill.packageRevision,
    },
    bindings,
    engine: "z-image",
    output: {
      role: LOCATION_ESTABLISHING_OUTPUT_ROLE,
      mediaKind: "image",
      cardinality: "one",
    },
  });
}
