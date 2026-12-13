import "server-only";

import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  Z_IMAGE_TURBO_MODEL_MANIFEST,
  Z_IMAGE_TURBO_PACKAGE_SHA256,
} from "@/lib/comfy/z-image-turbo";
import { FLUX2_KLEIN_4B_MODEL_MANIFEST, FLUX2_KLEIN_4B_PACKAGE_ID, FLUX2_KLEIN_4B_PACKAGE_REVISION, FLUX2_KLEIN_BASE_4B_CARD_MODEL_MANIFEST, FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_ID, FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_REVISION } from "@/lib/comfy/flux2-klein-4b";
import type { WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import {
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  STORYBOARD_CONCEPT_HEIGHT,
  STORYBOARD_CONCEPT_WIDTH,
  STORYBOARD_MAX_SEED,
  type StoryboardConceptEngine,
  type StoryboardConceptV1,
} from "@/lib/projects/storyboard-board-types";
import {
  storyboardConceptSourceSha256,
  storyboardConceptSourceSnapshot,
  type StoryboardConceptSourceSnapshot,
} from "@/lib/projects/storyboard-concept-contract";

/**
 * THE CONCEPT LANE (#118): one receipted z-image render of a world concept's
 * four blocks onto the board. The same package, raster and evidence shape as
 * the style preview lane, keyed on a board concept instead of a library
 * entry -- because a concept is the Director's proposal for THIS piece, and
 * the owner's rule is that the library is for looks an artist keeps.
 */
export const STORYBOARD_CONCEPT_EVIDENCE_EPOCH =
  "generation-receipt-v1:storyboard-concept:2026-09-02";
export const STORYBOARD_CONCEPT_RESOURCE_TYPE = "storyboard-concept";
export const STORYBOARD_CONCEPT_RECIPE_ID = "storyboard-concept-preview";
export const STORYBOARD_CONCEPT_RECIPE_VERSION = "1";
export const STORYBOARD_CONCEPT_PACKAGE_ID = "z-image-turbo";
export const STORYBOARD_CONCEPT_PACKAGE_SHA256 = Z_IMAGE_TURBO_PACKAGE_SHA256;
export const STORYBOARD_CONCEPT_PACKAGE_REVISION =
  `${STORYBOARD_CONCEPT_PACKAGE_ID}@sha256:${STORYBOARD_CONCEPT_PACKAGE_SHA256}`;
export const STORYBOARD_CONCEPT_OUTPUT_ROLE = "generated-image";
/* The same concept drawn by FLUX.2 klein: a Recipe of its own, because the package differs; its snapshot carries the engine and revision. */
export const STORYBOARD_CONCEPT_KLEIN_RECIPE_ID = "storyboard-concept-preview-klein";
export const STORYBOARD_CONCEPT_KLEIN_RECIPE_VERSION = "1";
/* The same concept on klein base's high-quality settings (owner, 2026-12-05). */
export const STORYBOARD_CONCEPT_KLEIN_CARD_RECIPE_ID = "storyboard-concept-preview-klein-card";
export const STORYBOARD_CONCEPT_KLEIN_CARD_RECIPE_VERSION = "1";

const ENGINE_PACKAGES: Readonly<Record<StoryboardConceptEngine, {
  readonly artifactId: string;
  readonly expectedRevisionId: string;
  readonly modelManifest: WorkflowModelDependencyManifest;
  readonly recipe: { readonly id: string; readonly version: string };
}>> = Object.freeze({
  "z-image-turbo": { artifactId: STORYBOARD_CONCEPT_PACKAGE_ID, expectedRevisionId: STORYBOARD_CONCEPT_PACKAGE_REVISION, modelManifest: Z_IMAGE_TURBO_MODEL_MANIFEST, recipe: { id: STORYBOARD_CONCEPT_RECIPE_ID, version: STORYBOARD_CONCEPT_RECIPE_VERSION } },
  "flux2-klein": { artifactId: FLUX2_KLEIN_4B_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_4B_PACKAGE_REVISION, modelManifest: FLUX2_KLEIN_4B_MODEL_MANIFEST, recipe: { id: STORYBOARD_CONCEPT_KLEIN_RECIPE_ID, version: STORYBOARD_CONCEPT_KLEIN_RECIPE_VERSION } },
  "flux2-klein-card": { artifactId: FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_REVISION, modelManifest: FLUX2_KLEIN_BASE_4B_CARD_MODEL_MANIFEST, recipe: { id: STORYBOARD_CONCEPT_KLEIN_CARD_RECIPE_ID, version: STORYBOARD_CONCEPT_KLEIN_CARD_RECIPE_VERSION } },
});

/** The pinned package a concept draws with: its engine's, Z-Image when it has none. */
export function storyboardConceptPackageFor(concept: Pick<StoryboardConceptV1, "engine">): { readonly artifactId: string; readonly expectedRevisionId: string } {
  const pkg = ENGINE_PACKAGES[concept.engine ?? "z-image-turbo"];
  return { artifactId: pkg.artifactId, expectedRevisionId: pkg.expectedRevisionId };
}
/** Four blocks of bounded phrases and a 900-character design, with room for the labels. */
export const STORYBOARD_CONCEPT_MAX_BOUND_PROMPT = 4_000;

const BINDING_IDS = ["prompt", "seed", "width", "height", "outputPrefix"] as const;
const SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export class StoryboardConceptContractError extends Error {
  readonly code: "invalid-request" | "invalid-source" | "invalid-payload";

  constructor(code: StoryboardConceptContractError["code"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "StoryboardConceptContractError";
    this.code = code;
  }
}

/** A concept preview takes no settings: prompt, seed and raster come from the concept, inside its SHA. */
export function parseStoryboardConceptPreviewRequest(raw: string): Record<string, never> {
  let value: unknown;
  try {
    value = raw.trim() ? JSON.parse(raw) : {};
  } catch (error) {
    throw new StoryboardConceptContractError("invalid-request", "The concept preview request is not valid JSON.", { cause: error });
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new StoryboardConceptContractError("invalid-request", "The request must be an object.");
  }
  const keys = Object.keys(value as Record<string, unknown>);
  if (keys.length > 0) {
    throw new StoryboardConceptContractError(
      "invalid-request",
      `A concept preview takes no settings; the prompt, seed and raster are the concept's own. Unexpected: ${keys.join(", ")}.`,
    );
  }
  return {};
}

export function storyboardConceptOutputPrefix(projectId: string, conceptId: string): string {
  if (!SAFE_TOKEN.test(projectId) || !SAFE_TOKEN.test(conceptId)) {
    throw new StoryboardConceptContractError("invalid-source", "The stored project or concept id is not safe for a ComfyUI output prefix.");
  }
  return `storyboard/${projectId}/concepts/${conceptId}`;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parsedSourceSnapshot(payload: WorkflowPackageJobPayload): StoryboardConceptSourceSnapshot {
  const source = record(payload.resource.sourceSnapshot);
  const keys = source ? Object.keys(source).sort().join(",") : "";
  const base = ["projectId", "conceptId", "composedPrompt", "seed", "width", "height"];
  const engine = source?.engine === "flux2-klein" || source?.engine === "flux2-klein-card" ? source.engine : null;
  const revision = engine === "flux2-klein-card" ? FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_REVISION : FLUX2_KLEIN_4B_PACKAGE_REVISION, klein = engine !== null;
  if (
    !source
    || keys !== (klein ? [...base, "engine", "packageRevision"] : base).sort().join(",")
    || (klein && source.packageRevision !== revision)
    || typeof source.projectId !== "string"
    || typeof source.conceptId !== "string"
    || typeof source.composedPrompt !== "string"
    || typeof source.seed !== "number"
    || typeof source.width !== "number"
    || typeof source.height !== "number"
    || source.conceptId !== payload.resource.id
  ) {
    throw new StoryboardConceptContractError("invalid-payload", "The concept source snapshot is malformed or cites another concept.");
  }
  return {
    projectId: source.projectId,
    conceptId: source.conceptId,
    ...(engine ? { engine, packageRevision: revision } : {}),
    composedPrompt: source.composedPrompt,
    seed: source.seed,
    width: source.width,
    height: source.height,
  };
}

function bindingMap(bindings: readonly WorkflowPackageBinding[]): Map<string, unknown> {
  const ids = bindings.map((binding) => binding.slotId);
  if (ids.length !== BINDING_IDS.length || BINDING_IDS.some((id) => !ids.includes(id))) {
    throw new StoryboardConceptContractError("invalid-payload", "The concept package must bind exactly prompt, seed, width, height and outputPrefix.");
  }
  return new Map(bindings.map((binding) => [binding.slotId, binding.value]));
}

export function assertStoryboardConceptPreviewPayload(value: unknown): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new StoryboardConceptContractError("invalid-payload", "The concept preview payload is malformed.", { cause: error });
  }
  const recorded = record(payload.resource.sourceSnapshot)?.engine;
  const snapshotEngine: StoryboardConceptEngine = recorded === "flux2-klein" || recorded === "flux2-klein-card" ? recorded : "z-image-turbo";
  const pkg = ENGINE_PACKAGES[snapshotEngine];
  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== pkg.modelManifest.manifestSha256
    || payload.evidenceEpoch !== STORYBOARD_CONCEPT_EVIDENCE_EPOCH
    || payload.resource.type !== STORYBOARD_CONCEPT_RESOURCE_TYPE
    || payload.recipe.id !== pkg.recipe.id
    || payload.recipe.version !== pkg.recipe.version
    || payload.package.artifactId !== pkg.artifactId
    || payload.package.expectedRevisionId !== pkg.expectedRevisionId
    /* the residency guardian's family for a small text-to-image model, as the panel lane's klein engine uses */
    || payload.engine !== "z-image"
    || payload.output.role !== STORYBOARD_CONCEPT_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new StoryboardConceptContractError("invalid-payload", "The concept preview Recipe, revision, engine, or output identity is unsupported.");
  }
  const source = parsedSourceSnapshot(payload);
  if (storyboardConceptSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new StoryboardConceptContractError("invalid-payload", "The concept source snapshot does not match its SHA-256.");
  }
  const intent = record(payload.intent);
  if (!intent || Object.keys(intent).length !== 0) {
    throw new StoryboardConceptContractError("invalid-payload", "A concept preview carries no intent: every input is the concept's own.");
  }
  const bound = bindingMap(payload.bindings);
  const prompt = bound.get("prompt");
  if (typeof prompt !== "string" || prompt.trim().length === 0 || prompt.length > STORYBOARD_CONCEPT_MAX_BOUND_PROMPT) {
    throw new StoryboardConceptContractError("invalid-payload", `The concept prompt binding must be text of at most ${STORYBOARD_CONCEPT_MAX_BOUND_PROMPT} characters.`);
  }
  if (prompt !== source.composedPrompt) {
    throw new StoryboardConceptContractError("invalid-payload", "The concept prompt binding differs from the snapshot's four blocks.");
  }
  if (bound.get("seed") !== source.seed) {
    throw new StoryboardConceptContractError("invalid-payload", "The concept seed binding differs from the concept's own seed.");
  }
  /* Landscape for worlds, frames and places; its portrait turn for a full figure (#169). Nothing else. */
  const landscape = source.width === STORYBOARD_CONCEPT_WIDTH && source.height === STORYBOARD_CONCEPT_HEIGHT;
  const portrait = source.width === STORYBOARD_CONCEPT_HEIGHT && source.height === STORYBOARD_CONCEPT_WIDTH;
  if ((!landscape && !portrait) || bound.get("width") !== source.width || bound.get("height") !== source.height) {
    throw new StoryboardConceptContractError("invalid-payload", `A concept picture is pinned to ${STORYBOARD_CONCEPT_WIDTH}x${STORYBOARD_CONCEPT_HEIGHT}, or ${STORYBOARD_CONCEPT_HEIGHT}x${STORYBOARD_CONCEPT_WIDTH} for a full figure.`);
  }
  if (bound.get("outputPrefix") !== storyboardConceptOutputPrefix(source.projectId, source.conceptId)) {
    throw new StoryboardConceptContractError("invalid-payload", "The concept output prefix is not the exact Recipe-owned prefix.");
  }
  return payload;
}

export function createStoryboardConceptPreviewPayload(input: {
  readonly projectId: string;
  readonly concept: Pick<StoryboardConceptV1, "id" | "tags" | "target" | "design" | "style" | "seed" | "engine" | "raster">;
}): WorkflowPackageJobPayload {
  const pkg = ENGINE_PACKAGES[input.concept.engine ?? "z-image-turbo"];
  if (!Number.isInteger(input.concept.seed) || input.concept.seed < 0 || input.concept.seed > STORYBOARD_MAX_SEED) {
    throw new StoryboardConceptContractError("invalid-source", "The concept's seed is not a valid seed.");
  }
  const source = storyboardConceptSourceSnapshot(input.projectId, input.concept);
  const bindings: WorkflowPackageBinding[] = [
    { slotId: "prompt", value: source.composedPrompt },
    { slotId: "seed", value: source.seed },
    { slotId: "width", value: source.width },
    { slotId: "height", value: source.height },
    { slotId: "outputPrefix", value: storyboardConceptOutputPrefix(source.projectId, source.conceptId) },
  ];
  return assertStoryboardConceptPreviewPayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: pkg.modelManifest,
    evidenceEpoch: STORYBOARD_CONCEPT_EVIDENCE_EPOCH,
    resource: {
      type: STORYBOARD_CONCEPT_RESOURCE_TYPE,
      id: source.conceptId,
      sourceSnapshot: source,
      sourceSha256: storyboardConceptSourceSha256(source),
    },
    intent: {},
    recipe: { id: pkg.recipe.id, version: pkg.recipe.version },
    package: { artifactId: pkg.artifactId, expectedRevisionId: pkg.expectedRevisionId },
    bindings,
    engine: "z-image",
    output: { role: STORYBOARD_CONCEPT_OUTPUT_ROLE, mediaKind: "image", cardinality: "one" },
  });
}
