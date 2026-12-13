import "server-only";

import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  Z_IMAGE_TURBO_MODEL_MANIFEST,
  Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256,
  Z_IMAGE_TURBO_PACKAGE_REVISION,
} from "@/lib/comfy/z-image-turbo";
import {
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  stylePreviewPrompt,
  stylePreviewSourceSha256,
  type StylePreviewSourceSnapshot,
} from "@/lib/projects/style-store";
import {
  STYLE_NOTE_MAX,
  STYLE_KINDS,
  resolveStyleSubject,
  type StyleKind,
  type StylePreviewSubject,
} from "@/lib/projects/style-input";

/**
 * THE EXACT, RECEIPTED CONTRACT FOR ONE STYLE PREVIEW.
 *
 * The request carries a seed and optional subject. The source snapshot carries
 * the library words and, from recipe 2, their axis. The frozen subject stays in
 * the intent; the prompt must match their composition exactly. Recipe 1 retains
 * its original tag-only snapshot and prompt placement for historical Runs.
 * Adoption appends each render without replacing previous evidence.
 *
 * ## The raster, and why it is pinned rather than validated
 *
 * 1344x768 is the size the 43 measured probes were rendered at, and comparing a
 * new style against that body of evidence is the entire point of the library.
 * A style rendered at another size is not comparable to the proofs already on
 * disk, so the size is not a knob -- offering one would let a producer silently
 * leave the only frame of reference they have.
 */
export const STYLE_PREVIEW_EVIDENCE_EPOCH =
  "generation-receipt-v1:style-preview:2026-08-31";
export const STYLE_PREVIEW_RECIPE_ID = "style-preview";
export const STYLE_PREVIEW_RECIPE_VERSION = "2";
const LEGACY_STYLE_PREVIEW_RECIPE_VERSION = "1";
export const STYLE_PREVIEW_PACKAGE_ID = "z-image-turbo";
export const STYLE_PREVIEW_PACKAGE_REVISION = Z_IMAGE_TURBO_PACKAGE_REVISION;
export const STYLE_PREVIEW_OUTPUT_ROLE = "generated-image";
export const STYLE_PREVIEW_RESOURCE_TYPE = "style-preview";
export const STYLE_PREVIEW_WIDTH = 1344;
export const STYLE_PREVIEW_HEIGHT = 768;
export const STYLE_PREVIEW_MAX_SEED = 2_147_483_647;
/**
 * A subject is a scene, not a screenplay. Generous enough for the reference
 * one (about 250 characters) several times over, bounded so a paste of a whole
 * document cannot become a bound prompt.
 */
export const SUBJECT_MAX_CHARS = STYLE_NOTE_MAX * 2;
/**
 * Re-exported from a client-safe module, never redeclared: the playground needs
 * this number and cannot import a `server-only` file. One number, two reachable
 * addresses, no second literal.
 */
export { STYLE_PREVIEW_REFERENCE_SEED } from "@/lib/projects/style-preview-seed";

const BINDING_IDS = ["prompt", "seed", "width", "height", "outputPrefix"] as const;
const SAFE_STYLE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export class StylePreviewContractError extends Error {
  readonly code: "invalid-request" | "invalid-source" | "invalid-payload";

  constructor(
    code: StylePreviewContractError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "StylePreviewContractError";
    this.code = code;
  }
}

export interface StylePreviewIntent {
  readonly seed: number | null;
  /**
   * THE SCENE, and it is the producer's.
   *
   * Absent means the reference subject -- the one every shipped proof was drawn
   * against, so an unspecified preview is comparable with the library. Present
   * means they are exploring, which is the other half of what this surface is
   * for and was impossible for one revision.
   */
  readonly subject: Partial<StylePreviewSubject> | null;
}

/**
 * Parse the request body, which may carry a seed and nothing else.
 *
 * An unknown key is REFUSED rather than ignored. A client sending `width`
 * expecting it to be honoured would otherwise get a silently different render
 * than it asked for, and this lane's whole value is that the only variable is
 * the style.
 */
export function parseStylePreviewRequest(body: string): StylePreviewIntent {
  let value: unknown;
  try {
    value = body.trim() ? JSON.parse(body) : {};
  } catch (error) {
    throw new StylePreviewContractError(
      "invalid-request", "The style preview request is not valid JSON.", { cause: error },
    );
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new StylePreviewContractError("invalid-request", "The request must be an object.");
  }
  const ACCEPTED = ["seed", "target", "design"];
  const keys = Object.keys(value as Record<string, unknown>);
  const unknown = keys.filter((key) => !ACCEPTED.includes(key));
  if (unknown.length > 0) {
    throw new StylePreviewContractError(
      "invalid-request",
      `A style preview accepts a seed and a subject (target, design). The RASTER stays `
      + `pinned so two renders of one subject stay comparable. Unexpected: `
      + `${unknown.join(", ")}.`,
    );
  }
  const subjectField = (key: "target" | "design"): string | undefined => {
    const raw = (value as Record<string, unknown>)[key];
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw !== "string") {
      throw new StylePreviewContractError("invalid-request", `${key} must be text.`);
    }
    if (raw.length > SUBJECT_MAX_CHARS) {
      throw new StylePreviewContractError(
        "invalid-request",
        `${key} is ${raw.length} characters; the limit is ${SUBJECT_MAX_CHARS}.`,
      );
    }
    return raw;
  };
  const target = subjectField("target");
  const design = subjectField("design");
  const subject = target === undefined && design === undefined ? null : { target, design };
  const raw = (value as { seed?: unknown }).seed;
  if (raw === undefined || raw === null) return { seed: null, subject };
  if (
    typeof raw !== "number" || !Number.isInteger(raw)
    || raw < 0 || raw > STYLE_PREVIEW_MAX_SEED
  ) {
    throw new StylePreviewContractError(
      "invalid-request",
      `The seed must be a whole number between 0 and ${STYLE_PREVIEW_MAX_SEED}.`,
    );
  }
  return { seed: raw, subject };
}

export function stylePreviewOutputPrefix(styleId: string): string {
  if (!SAFE_STYLE_TOKEN.test(styleId)) {
    throw new StylePreviewContractError(
      "invalid-source", "The stored style id is not safe for a ComfyUI output prefix.",
    );
  }
  return `style-library/${styleId}`;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactObjectKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sorted = [...expected].sort();
  return actual.length === sorted.length && actual.every((key, i) => key === sorted[i]);
}

function parsedSourceSnapshot(payload: WorkflowPackageJobPayload): StylePreviewSourceSnapshot {
  const source = record(payload.resource.sourceSnapshot);
  const version2 = source?.version === 2;
  if (
    !source
    || !exactObjectKeys(source, version2 ? ["version", "id", "kind", "tags", "styleTags"] : ["id", "tags", "styleTags"])
    || (version2 && !STYLE_KINDS.includes(source.kind as StyleKind))
    || typeof source.id !== "string"
    || typeof source.tags !== "string"
    || typeof source.styleTags !== "string"
    || source.id !== payload.resource.id
  ) {
    throw new StylePreviewContractError(
      "invalid-payload",
      "The style preview source snapshot is malformed or cites another style.",
    );
  }
  const fields = { id: source.id, tags: source.tags, styleTags: source.styleTags };
  return version2 ? { version: 2, ...fields, kind: source.kind as StyleKind } : fields;
}

/** The scene this payload records, as stored in its intent. */
function intentSubject(payload: WorkflowPackageJobPayload): Partial<StylePreviewSubject> | null {
  const intent = payload.intent as { subject?: unknown } | null;
  const raw = intent?.subject;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { target, design } = raw as Record<string, unknown>;
  return {
    ...(typeof target === "string" ? { target } : {}),
    ...(typeof design === "string" ? { design } : {}),
  };
}

function bindingMap(bindings: readonly WorkflowPackageBinding[]): Map<string, unknown> {
  const ids = bindings.map((binding) => binding.slotId);
  if (ids.length !== BINDING_IDS.length || BINDING_IDS.some((id) => !ids.includes(id))) {
    throw new StylePreviewContractError(
      "invalid-payload",
      "The style preview package must bind exactly prompt, seed, width, height and outputPrefix.",
    );
  }
  return new Map(bindings.map((binding) => [binding.slotId, binding.value]));
}

/**
 * Validate every style preview cross-link at the immutable payload boundary.
 *
 * NO LEGACY READ POLICY, unlike the item lane. That lane carries one because it
 * has v1 evidence on disk from before the model manifest was bound. This Recipe
 * has never shipped an unbound payload, so accepting one would be accepting a
 * shape that has never existed -- a door with nothing behind it.
 */
export function assertStylePreviewPayload(value: unknown): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new StylePreviewContractError(
      "invalid-payload", "The style preview payload is malformed.", { cause: error },
    );
  }

  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256
    || payload.evidenceEpoch !== STYLE_PREVIEW_EVIDENCE_EPOCH
    || payload.resource.type !== STYLE_PREVIEW_RESOURCE_TYPE
    || payload.recipe.id !== STYLE_PREVIEW_RECIPE_ID
    || ![LEGACY_STYLE_PREVIEW_RECIPE_VERSION, STYLE_PREVIEW_RECIPE_VERSION].includes(payload.recipe.version)
    || payload.package.artifactId !== STYLE_PREVIEW_PACKAGE_ID
    || payload.package.expectedRevisionId !== STYLE_PREVIEW_PACKAGE_REVISION
    || payload.engine !== "z-image"
    || payload.output.role !== STYLE_PREVIEW_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new StylePreviewContractError(
      "invalid-payload", "The style preview payload does not match this Recipe.",
    );
  }

  const source = parsedSourceSnapshot(payload);
  const recipeVersion = source.version === 2 ? STYLE_PREVIEW_RECIPE_VERSION : LEGACY_STYLE_PREVIEW_RECIPE_VERSION;
  if (payload.recipe.version !== recipeVersion) {
    throw new StylePreviewContractError("invalid-payload", "The style preview Recipe version does not match its source snapshot.");
  }
  if (stylePreviewSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new StylePreviewContractError(
      "invalid-payload", "The style preview source digest does not match its snapshot.",
    );
  }

  const bound = bindingMap(payload.bindings);
  /*
   * THE BOUND PROMPT IS THE SNAPSHOT'S PROMPT, byte for byte.
   *
   * This is the check the whole Recipe turns on. The snapshot is what the
   * digest covers and the binding is what ComfyUI actually renders; if they can
   * differ then the receipt describes a picture that was never made, and every
   * recovery matches the wrong image. Nothing else in this file matters if this
   * is missing.
   */
  /*
   * THE BOUND PROMPT IS COMPOSED FROM THE SNAPSHOT AND THE INTENT, and must
   * equal what the composer produces from exactly those two.
   *
   * The digest covers the STYLE; the intent carries the scene. Checking the
   * composition rather than a stored string is what keeps those two honest
   * together: a payload whose prompt drifted from either half is refused, so a
   * receipt can never describe a picture made from a different style OR a
   * different scene than it records.
   */
  const expectedPrompt = stylePreviewPrompt(
    { tags: source.tags ? source.tags.split(", ") : [],
      styleTags: source.styleTags ? source.styleTags.split(", ") : [],
      ...(source.version === 2 ? { kind: source.kind } : {}) },
    resolveStyleSubject(intentSubject(payload)),
  );
  if (bound.get("prompt") !== expectedPrompt) {
    throw new StylePreviewContractError(
      "invalid-payload",
      "The bound prompt is not what this style and subject compose to.",
    );
  }
  if (bound.get("width") !== STYLE_PREVIEW_WIDTH || bound.get("height") !== STYLE_PREVIEW_HEIGHT) {
    throw new StylePreviewContractError(
      "invalid-payload",
      `A style preview is pinned to ${STYLE_PREVIEW_WIDTH}x${STYLE_PREVIEW_HEIGHT}, so two `
      + "styles stay comparable.",
    );
  }
  const seed = bound.get("seed");
  if (typeof seed !== "number" || !Number.isInteger(seed) || seed < 0 || seed > STYLE_PREVIEW_MAX_SEED) {
    throw new StylePreviewContractError("invalid-payload", "The bound seed is not a valid seed.");
  }
  if (bound.get("outputPrefix") !== stylePreviewOutputPrefix(source.id)) {
    throw new StylePreviewContractError(
      "invalid-payload", "The bound output prefix does not belong to this style.",
    );
  }
  return payload;
}

export interface CreateStylePreviewPayloadInput {
  readonly source: StylePreviewSourceSnapshot;
  readonly intent: StylePreviewIntent;
  readonly generatedSeed: number;
}

/** Resolve Recipe defaults once, then immediately validate the durable payload. */
export function createStylePreviewPayload(
  input: CreateStylePreviewPayloadInput,
): WorkflowPackageJobPayload {
  const seed = input.intent.seed ?? input.generatedSeed;
  const subject = resolveStyleSubject(input.intent.subject);
  const prompt = stylePreviewPrompt(
    { tags: input.source.tags ? input.source.tags.split(", ") : [],
      styleTags: input.source.styleTags ? input.source.styleTags.split(", ") : [],
      ...(input.source.version === 2 ? { kind: input.source.kind } : {}) },
    subject,
  );
  const bindings: WorkflowPackageBinding[] = [
    { slotId: "prompt", value: prompt },
    { slotId: "seed", value: seed },
    { slotId: "width", value: STYLE_PREVIEW_WIDTH },
    { slotId: "height", value: STYLE_PREVIEW_HEIGHT },
    { slotId: "outputPrefix", value: stylePreviewOutputPrefix(input.source.id) },
  ];
  return assertStylePreviewPayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: Z_IMAGE_TURBO_MODEL_MANIFEST,
    evidenceEpoch: STYLE_PREVIEW_EVIDENCE_EPOCH,
    resource: {
      type: STYLE_PREVIEW_RESOURCE_TYPE,
      id: input.source.id,
      sourceSnapshot: input.source,
      sourceSha256: stylePreviewSourceSha256(input.source),
    },
    /*
     * THE SUBJECT IS RESOLVED INTO THE INTENT, not left partial. A stored
     * payload that said "target: null" would be a receipt that cannot tell you
     * what was drawn without knowing which default was current when it ran --
     * and defaults move.
     */
    intent: { seed: input.intent.seed, subject },
    recipe: { id: STYLE_PREVIEW_RECIPE_ID, version: input.source.version === 2 ? STYLE_PREVIEW_RECIPE_VERSION : LEGACY_STYLE_PREVIEW_RECIPE_VERSION },
    package: {
      artifactId: STYLE_PREVIEW_PACKAGE_ID,
      expectedRevisionId: STYLE_PREVIEW_PACKAGE_REVISION,
    },
    bindings,
    engine: "z-image",
    output: {
      role: STYLE_PREVIEW_OUTPUT_ROLE,
      mediaKind: "image",
      cardinality: "one",
    },
  });
}
