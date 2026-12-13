import "server-only";

import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  wordsStillPackageForRecipe,
  wordsStillPackageOn,
  wordsStillRecipeId,
  type WordsStillPackage,
} from "@/lib/comfy/words-still-package";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import {
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  characterReferenceSourceSha256,
  characterReferenceSourceSnapshot,
  type CharacterReferenceSourceSnapshot,
} from "@/lib/projects/character-store";
import {
  CHARACTER_REFERENCE_DIMS,
  CHARACTER_REFERENCE_MAX_SEED,
  CHARACTER_REFERENCE_OUTPUT_ROLE,
  CHARACTER_REFERENCE_RECIPE_ID,
  CHARACTER_REFERENCE_RECIPE_VERSION,
  characterReferenceOutputPrefix,
  compileCharacterReferencePrompt,
  isCharacterReferenceRecipeView,
  type CharacterReferenceRecipeView,
} from "@/lib/projects/character-reference-recipe";
import type { CharacterConfig } from "@/lib/projects/types";

/**
 * The immutable payload boundary for `character-reference@1`.
 *
 * Every cross-link a stored receipt will later be re-read against is validated
 * here, once, at admission — so a Run that reaches the worker cannot disagree
 * with the Recipe that admitted it.
 *
 * ## Why there is no legacy-read policy
 *
 * The item and location contracts carry an `allowLegacyRead` branch that accepts
 * the older, pre-model-bound contract version, because both lanes have stored
 * receipts predating it. The character lane has NONE: it never produced a
 * receipt at all, so there is no historical evidence to stay compatible with.
 * Adding a legacy branch "for symmetry" would create a weaker acceptance path
 * with nothing to justify it, so this contract is strict-only.
 *
 * ## Why the prompt binding is compiled, not passed through
 *
 * Item and location bind the description directly. This Recipe compiles it —
 * framing clause, studio conditions, and `stripScreenGraphics` on the positive
 * side, because at cfg≈1 the trailing "no text, no watermark" is inert. The
 * contract therefore recomputes the compiled prompt and refuses a binding that
 * differs, which is what stops a caller from smuggling arbitrary text into a
 * lane whose whole purpose is a consistent reference pack.
 */

export const CHARACTER_REFERENCE_EVIDENCE_EPOCH = "generation-receipt-v1:2026-07-13";
export const CHARACTER_REFERENCE_PACKAGE_ID = "z-image-turbo";
export const CHARACTER_REFERENCE_PACKAGE_SHA256 =
  "3574754a502ca891c59a6eee51e029ef3eabe83c74516b31de57f7fab6f366c4";
export const CHARACTER_REFERENCE_PACKAGE_REVISION =
  `${CHARACTER_REFERENCE_PACKAGE_ID}@sha256:${CHARACTER_REFERENCE_PACKAGE_SHA256}` as const;

/**
 * The resource type this lane writes into `cockpit_jobs.resource_type`.
 *
 * No contract-version bump is needed to introduce it: `lib/receipts/read.ts`
 * validates the type by FORMAT (a kebab-case regex), not by membership in a
 * closed set, and the column carries no CHECK constraint.
 */
export const CHARACTER_REFERENCE_RESOURCE_TYPE = "character-reference";

/** Exactly the keys a request may carry, and exactly the slots it must bind. */
const REQUEST_KEYS = ["seed", "view"] as const;
const BINDING_IDS = ["prompt", "seed", "width", "height", "outputPrefix"] as const;

/**
 * Dimensions are NOT requestable, unlike the item lane.
 *
 * A reference pack is only useful if its views agree on everything except the
 * camera, and the four sizes are pinned by the Recipe for that reason. Letting a
 * caller pass width/height would let one view be generated at a geometry the
 * pack's other three were not, which is the failure the pinning exists to stop.
 */
export interface CharacterReferenceIntent {
  readonly seed: number | null;
  readonly view: CharacterReferenceRecipeView;
}

export class CharacterReferenceContractError extends Error {
  readonly code: "invalid-request" | "invalid-source" | "invalid-payload";

  constructor(
    code: CharacterReferenceContractError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CharacterReferenceContractError";
    this.code = code;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function validSeed(value: unknown): value is number {
  return typeof value === "number"
    && Number.isInteger(value)
    && value >= 0
    && value <= CHARACTER_REFERENCE_MAX_SEED;
}

function exactObjectKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sorted = [...expected].sort();
  return actual.length === sorted.length && actual.every((k, i) => k === sorted[i]);
}

/** Parse a producer request into an exact intent, refusing anything extra. */
export function parseCharacterReferenceRequest(value: unknown): CharacterReferenceIntent {
  const body = record(value);
  if (!body) {
    throw new CharacterReferenceContractError(
      "invalid-request",
      "A character reference request must be an object.",
    );
  }
  for (const key of Object.keys(body)) {
    if (!(REQUEST_KEYS as readonly string[]).includes(key)) {
      throw new CharacterReferenceContractError(
        "invalid-request",
        `A character reference request may not carry "${key}".`,
      );
    }
  }
  if (!isCharacterReferenceRecipeView(body.view)) {
    throw new CharacterReferenceContractError(
      "invalid-request",
      "A character reference request must name one of headshot, body, side or back.",
    );
  }
  const seed = body.seed === undefined || body.seed === null ? null : body.seed;
  if (seed !== null && !validSeed(seed)) {
    throw new CharacterReferenceContractError(
      "invalid-request",
      "A character reference seed must be a non-negative 32-bit integer.",
    );
  }
  return Object.freeze({ seed: seed as number | null, view: body.view });
}

function parsedSourceSnapshot(
  payload: WorkflowPackageJobPayload,
): CharacterReferenceSourceSnapshot {
  const source = record(payload.resource.sourceSnapshot);
  if (
    !source
    || !exactObjectKeys(source, ["id", "name", "description", "config", "view"])
    || typeof source.id !== "string"
    || typeof source.name !== "string"
    || typeof source.description !== "string"
    || !(source.config === null || record(source.config))
    || !isCharacterReferenceRecipeView(source.view)
    || source.id !== payload.resource.id
  ) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference source snapshot is malformed or cites another character.",
    );
  }
  return characterReferenceSourceSnapshot(
    {
      id: source.id,
      name: source.name,
      description: source.description,
      // `Character.config` is optional and the snapshot normalises absent to
      // null, so a stored null must be handed back as undefined here.
      config: (source.config as CharacterConfig | null) ?? undefined,
    },
    source.view,
  );
}

function bindingMap(
  bindings: readonly WorkflowPackageBinding[],
): Map<string, unknown> {
  const ids = bindings.map((binding) => binding.slotId);
  if (
    ids.length !== BINDING_IDS.length
    || BINDING_IDS.some((slotId) => !ids.includes(slotId))
  ) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference package must bind exactly prompt, seed, width, height and outputPrefix.",
    );
  }
  return new Map(bindings.map((binding) => [binding.slotId, binding.value]));
}

/** Strict authority for every admission and execution path. */
export function assertCharacterReferencePayload(
  value: unknown,
): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference payload is malformed.",
      { cause: error },
    );
  }

  // The package is the Recipe's: Z-Image for character-reference, klein base for
  // its -klein twin (the DGX Spark's, 2026-09-28), read from the payload.
  const variant = wordsStillPackageForRecipe(CHARACTER_REFERENCE_RECIPE_ID, payload.recipe.id);
  if (
    !variant
    || payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== variant.modelManifest.manifestSha256
    || payload.evidenceEpoch !== CHARACTER_REFERENCE_EVIDENCE_EPOCH
    || payload.resource.type !== CHARACTER_REFERENCE_RESOURCE_TYPE
    || payload.recipe.version !== CHARACTER_REFERENCE_RECIPE_VERSION
    || payload.package.artifactId !== variant.packageId
    || payload.package.expectedRevisionId !== variant.packageRevision
    || payload.engine !== "z-image"
    || payload.output.role !== CHARACTER_REFERENCE_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference Recipe, revision, engine or output identity is unsupported.",
    );
  }

  const source = parsedSourceSnapshot(payload);
  if (characterReferenceSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference source snapshot does not match its SHA-256.",
    );
  }

  const intent = record(payload.intent);
  if (!intent || !exactObjectKeys(intent, REQUEST_KEYS)) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference intent must contain exactly seed and view.",
    );
  }
  if (intent.seed !== null && !validSeed(intent.seed)) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference intent seed is invalid.",
    );
  }
  if (intent.view !== source.view) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference intent view differs from the source snapshot's view.",
    );
  }

  const bindings = bindingMap(payload.bindings);

  // The prompt is RECOMPILED and compared, not merely type-checked. This lane
  // exists to produce a consistent reference pack, so arbitrary text in the
  // prompt slot would defeat its purpose while still looking like a valid Run.
  const expectedPrompt = compileCharacterReferencePrompt(source.description, source.view);
  if (bindings.get("prompt") !== expectedPrompt) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference prompt binding is not the Recipe-compiled prompt for this view.",
    );
  }

  const seed = bindings.get("seed");
  if (!validSeed(seed) || (intent.seed !== null && seed !== intent.seed)) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference seed binding differs from intent or policy.",
    );
  }

  const dims = CHARACTER_REFERENCE_DIMS[source.view];
  if (bindings.get("width") !== dims.width || bindings.get("height") !== dims.height) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference dimensions are not the Recipe's pinned size for this view.",
    );
  }

  if (bindings.get("outputPrefix") !== characterReferenceOutputPrefix(source.id, source.view)) {
    throw new CharacterReferenceContractError(
      "invalid-payload",
      "The character reference output prefix is not the exact Recipe-owned prefix.",
    );
  }
  return payload;
}

export interface CreateCharacterReferencePayloadInput {
  readonly source: CharacterReferenceSourceSnapshot;
  readonly intent: CharacterReferenceIntent;
  readonly generatedSeed: number;
  /** The words-only package: this machine's (klein base on the DGX Spark, Z-Image elsewhere) unless named. */
  readonly wordsStill?: WordsStillPackage;
}

/** Resolve Recipe defaults once, then immediately validate the durable payload. */
export function createCharacterReferencePayload(
  input: CreateCharacterReferencePayloadInput,
): WorkflowPackageJobPayload {
  const source = input.source;
  const dims = CHARACTER_REFERENCE_DIMS[source.view];
  const bindings: WorkflowPackageBinding[] = [
    { slotId: "prompt", value: compileCharacterReferencePrompt(source.description, source.view) },
    { slotId: "seed", value: input.intent.seed ?? input.generatedSeed },
    { slotId: "width", value: dims.width },
    { slotId: "height", value: dims.height },
    { slotId: "outputPrefix", value: characterReferenceOutputPrefix(source.id, source.view) },
  ];
  const wordsStill = input.wordsStill ?? wordsStillPackageOn(currentRuntimePolicy().id);
  return assertCharacterReferencePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: wordsStill.modelManifest,
    evidenceEpoch: CHARACTER_REFERENCE_EVIDENCE_EPOCH,
    resource: {
      type: CHARACTER_REFERENCE_RESOURCE_TYPE,
      id: source.id,
      sourceSnapshot: source,
      sourceSha256: characterReferenceSourceSha256(source),
    },
    intent: { seed: input.intent.seed, view: input.intent.view },
    recipe: {
      id: wordsStillRecipeId(CHARACTER_REFERENCE_RECIPE_ID, wordsStill),
      version: CHARACTER_REFERENCE_RECIPE_VERSION,
    },
    package: {
      artifactId: wordsStill.packageId,
      expectedRevisionId: wordsStill.packageRevision,
    },
    bindings,
    engine: "z-image",
    output: {
      role: CHARACTER_REFERENCE_OUTPUT_ROLE,
      mediaKind: "image",
      cardinality: "one",
    },
  });
}
