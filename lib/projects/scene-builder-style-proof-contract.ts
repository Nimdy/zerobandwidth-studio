import "server-only";

import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import {
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import type {
  SceneBuilderArtDirectionV1,
  SceneBuilderReferenceRole,
  SceneBuilderStyleConceptV1,
} from "@/lib/projects/scene-builder-studio-types";
import { sceneBuilderStudioSha256 } from "@/lib/projects/scene-builder-studio";

export const SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE = "project-style-proof" as const;
export const SCENE_BUILDER_STYLE_PROOF_EVIDENCE_EPOCH = "generation-receipt-v1:project-style-proof-anchored-qwen:2026-07-19";
export const SCENE_BUILDER_STYLE_PROOF_RECIPE_ID = "project-style-proof" as const;
export const SCENE_BUILDER_STYLE_PROOF_RECIPE_VERSION = "3" as const;
export const SCENE_BUILDER_STYLE_PROOF_PACKAGE_ID = QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID;
export const SCENE_BUILDER_STYLE_PROOF_PACKAGE_REVISION = QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION;
export const SCENE_BUILDER_STYLE_PROOF_OUTPUT_ROLE = "generated-image" as const;
export const SCENE_BUILDER_STYLE_PROOF_SOURCE_VERSION = 2 as const;
export const SCENE_BUILDER_STYLE_PROOF_MAX_SEED = 2_147_483_647;

const SHA256 = /^[a-f0-9]{64}$/;
const SAFE_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SOURCE_KEYS = [
  "version", "projectId", "sessionId", "sourceSetSha256", "artDirectionSha256",
  "conceptSetSha256", "anchor", "artDirection", "concept", "width", "height",
] as const;
const ANCHOR_KEYS = [
  "artifactId", "sha256", "byteLength", "mediaType", "originalName",
  "width", "height", "declaredRole",
] as const;
const ART_DIRECTION_KEYS = [
  "renderingMedium", "palette", "lighting", "composition", "scale", "materials",
  "characterLanguage", "environmentLanguage", "motionLanguage", "motifs",
  "temporalEvolution", "exclusions", "evidence",
] as const;
const EVIDENCE_KEYS = ["sourceArtifactId", "region", "observation", "confidence"] as const;
const INTENT_KEYS = ["conceptSha256", "proofSetId", "seed", "anchorSha256"] as const;
const BINDING_IDS = ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"] as const;

export interface SceneBuilderStyleProofAnchorSnapshot {
  readonly artifactId: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly mediaType: "image/png" | "image/jpeg" | "image/webp";
  readonly originalName: string;
  readonly width: number;
  readonly height: number;
  readonly declaredRole: SceneBuilderReferenceRole;
}

export interface SceneBuilderStyleProofSourceSnapshot {
  readonly version: typeof SCENE_BUILDER_STYLE_PROOF_SOURCE_VERSION;
  readonly projectId: string;
  readonly sessionId: string;
  readonly sourceSetSha256: string;
  readonly artDirectionSha256: string;
  readonly conceptSetSha256: string;
  readonly anchor: SceneBuilderStyleProofAnchorSnapshot;
  readonly artDirection: Readonly<SceneBuilderArtDirectionV1>;
  readonly concept: Readonly<SceneBuilderStyleConceptV1>;
  readonly width: number;
  readonly height: number;
}

export class SceneBuilderStyleProofContractError extends Error {
  readonly code: "invalid-source" | "invalid-payload";
  constructor(code: SceneBuilderStyleProofContractError["code"], message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "SceneBuilderStyleProofContractError";
    this.code = code;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length && actual.every((key, index) => key === canonical[index]);
}

function token(value: unknown, label: string): string {
  if (typeof value !== "string" || !SAFE_TOKEN.test(value)) {
    throw new SceneBuilderStyleProofContractError("invalid-source", `${label} is not a safe source token.`);
  }
  return value;
}

function sha(value: unknown, label: string): string {
  if (typeof value !== "string" || !SHA256.test(value)) {
    throw new SceneBuilderStyleProofContractError("invalid-source", `${label} must be a full SHA-256.`);
  }
  return value;
}

function text(value: unknown, label: string, max = 1_000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) {
    throw new SceneBuilderStyleProofContractError("invalid-source", `${label} must be bounded non-blank text.`);
  }
  return value.trim();
}

function textList(value: unknown, label: string, maxItems = 20, maxChars = 160): string[] {
  if (
    !Array.isArray(value)
    || value.length > maxItems
    || value.some((item) => typeof item !== "string" || !item.trim() || item.length > maxChars)
  ) {
    throw new SceneBuilderStyleProofContractError("invalid-source", `${label} must contain bounded text values.`);
  }
  return value.map((item) => (item as string).trim());
}

function anchorSnapshot(value: unknown): SceneBuilderStyleProofAnchorSnapshot {
  const anchor = record(value);
  const roles = new Set<SceneBuilderReferenceRole>([
    "series-style-bible", "project-storyboard", "scene-board",
    "visual-style-reference", "other-planning-evidence",
  ]);
  if (
    !anchor
    || !exactKeys(anchor, ANCHOR_KEYS)
    || !Number.isSafeInteger(anchor.byteLength)
    || (anchor.byteLength as number) < 1
    || !Number.isSafeInteger(anchor.width)
    || (anchor.width as number) < 1
    || !Number.isSafeInteger(anchor.height)
    || (anchor.height as number) < 1
    || !["image/png", "image/jpeg", "image/webp"].includes(String(anchor.mediaType))
    || !roles.has(anchor.declaredRole as SceneBuilderReferenceRole)
  ) {
    throw new SceneBuilderStyleProofContractError("invalid-source", "Style Proof anchor is malformed.");
  }
  const artifactId = sha(anchor.artifactId, "anchor artifactId");
  const artifactSha256 = sha(anchor.sha256, "anchor sha256");
  if (artifactId !== artifactSha256) {
    throw new SceneBuilderStyleProofContractError("invalid-source", "Style Proof anchor identity is inconsistent.");
  }
  return Object.freeze({
    artifactId,
    sha256: artifactSha256,
    byteLength: anchor.byteLength as number,
    mediaType: anchor.mediaType as SceneBuilderStyleProofAnchorSnapshot["mediaType"],
    originalName: text(anchor.originalName, "anchor originalName", 240),
    width: anchor.width as number,
    height: anchor.height as number,
    declaredRole: anchor.declaredRole as SceneBuilderReferenceRole,
  });
}

function artDirectionSnapshot(value: unknown): SceneBuilderArtDirectionV1 {
  const art = record(value);
  if (!art || !exactKeys(art, ART_DIRECTION_KEYS) || !Array.isArray(art.evidence) || art.evidence.length > 40) {
    throw new SceneBuilderStyleProofContractError("invalid-source", "Style Proof art direction is malformed.");
  }
  const evidence = art.evidence.map((value, index) => {
    const item = record(value);
    if (
      !item || !exactKeys(item, EVIDENCE_KEYS)
      || typeof item.confidence !== "number" || !Number.isFinite(item.confidence)
      || item.confidence < 0 || item.confidence > 1
    ) {
      throw new SceneBuilderStyleProofContractError("invalid-source", `Style Proof evidence ${index + 1} is malformed.`);
    }
    return Object.freeze({
      sourceArtifactId: sha(item.sourceArtifactId, `evidence ${index + 1} sourceArtifactId`),
      region: text(item.region, `evidence ${index + 1} region`, 80),
      observation: text(item.observation, `evidence ${index + 1} observation`, 500),
      confidence: item.confidence,
    });
  });
  if (!evidence.length) {
    throw new SceneBuilderStyleProofContractError("invalid-source", "Style Proof art direction requires source-bound evidence.");
  }
  return Object.freeze({
    renderingMedium: text(art.renderingMedium, "renderingMedium", 400),
    palette: textList(art.palette, "palette", 16, 80),
    lighting: text(art.lighting, "lighting", 500),
    composition: text(art.composition, "composition", 500),
    scale: text(art.scale, "scale", 300),
    materials: textList(art.materials, "materials", 16, 100),
    characterLanguage: text(art.characterLanguage, "characterLanguage", 500),
    environmentLanguage: text(art.environmentLanguage, "environmentLanguage", 500),
    motionLanguage: text(art.motionLanguage, "motionLanguage", 500),
    motifs: textList(art.motifs, "motifs", 20, 100),
    temporalEvolution: text(art.temporalEvolution, "temporalEvolution", 600),
    exclusions: textList(art.exclusions, "exclusions", 20, 120),
    evidence,
  });
}

function dimensions(width: unknown, height: unknown): { width: number; height: number } {
  if (
    !Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || (width as number) < 256 || (height as number) < 256
    || (width as number) > 2048 || (height as number) > 2048
    || (width as number) % 32 !== 0 || (height as number) % 32 !== 0
    || (width as number) * (height as number) > 2_097_152
  ) throw new SceneBuilderStyleProofContractError("invalid-source", "Style Proof dimensions are unsupported.");
  return { width: width as number, height: height as number };
}

function conceptSnapshot(value: unknown): SceneBuilderStyleConceptV1 {
  const concept = record(value);
  if (!concept || !exactKeys(concept, [
    "id", "title", "description", "palette", "lighting", "composition", "materials", "motifs",
    "characterTreatment", "environmentTreatment", "variationFromFaithful", "styleContract", "sha256",
  ])) throw new SceneBuilderStyleProofContractError("invalid-source", "Style Proof concept is malformed.");
  const snapshot = structuredClone(concept) as unknown as SceneBuilderStyleConceptV1;
  const { sha256, ...unsigned } = snapshot;
  if (!SHA256.test(sha256) || sceneBuilderStudioSha256(unsigned) !== sha256 || !snapshot.styleContract.trim()) {
    throw new SceneBuilderStyleProofContractError("invalid-source", "Style Proof concept identity is invalid.");
  }
  return Object.freeze(snapshot);
}

export function sceneBuilderStyleProofSourceSnapshot(value: unknown): SceneBuilderStyleProofSourceSnapshot {
  const source = record(value);
  if (!source || !exactKeys(source, SOURCE_KEYS) || source.version !== SCENE_BUILDER_STYLE_PROOF_SOURCE_VERSION) {
    throw new SceneBuilderStyleProofContractError("invalid-source", "Style Proof source snapshot is malformed.");
  }
  const size = dimensions(source.width, source.height);
  const anchor = anchorSnapshot(source.anchor);
  const artDirection = artDirectionSnapshot(source.artDirection);
  const artDirectionSha256 = sha(source.artDirectionSha256, "artDirectionSha256");
  if (sceneBuilderStudioSha256(artDirection) !== artDirectionSha256) {
    throw new SceneBuilderStyleProofContractError("invalid-source", "Style Proof art direction hash is inconsistent.");
  }
  return Object.freeze({
    version: SCENE_BUILDER_STYLE_PROOF_SOURCE_VERSION,
    projectId: token(source.projectId, "projectId"),
    sessionId: token(source.sessionId, "sessionId"),
    sourceSetSha256: sha(source.sourceSetSha256, "sourceSetSha256"),
    artDirectionSha256,
    conceptSetSha256: sha(source.conceptSetSha256, "conceptSetSha256"),
    anchor,
    artDirection,
    concept: conceptSnapshot(source.concept),
    width: size.width,
    height: size.height,
  });
}

export function sceneBuilderStyleProofSourceSha256(source: SceneBuilderStyleProofSourceSnapshot): string {
  return stableJsonSha256(sceneBuilderStyleProofSourceSnapshot(source));
}

export function sceneBuilderStyleProofResourceId(projectId: string, sessionId: string, conceptSha256: string): string {
  return `${token(projectId, "projectId")}:${token(sessionId, "sessionId")}:${sha(conceptSha256, "conceptSha256")}`;
}

export function sceneBuilderStyleProofPrompt(source: SceneBuilderStyleProofSourceSnapshot): string {
  const exact = sceneBuilderStyleProofSourceSnapshot(source);
  const art = exact.artDirection;
  const invariant = [
    "Neon Steelwave continuity: deep black or indigo negative space",
    "electric cyan, violet, magenta, and restrained warm signal highlights",
    "wireframe or particle-filament figure construction when figures appear",
    "clean luminous edge language, crisp signal trails, waveform/ring/pulse motifs",
    "cinematic high-contrast frame design with controlled bloom and no rainbow-neon soup",
  ].join("; ");
  return [
    "Create one new single-frame cinematic Style Proof, not an edit of the source document layout.",
    "Use Image 1 as the sole visual authority for rendering medium, line and edge treatment, material behavior, palette, contrast, bloom, texture, and visual density.",
    "Use the written analysis only as supporting clarification; if it conflicts with Image 1, follow Image 1.",
    `Preserve the series visual grammar inside every variant: ${invariant}.`,
    `Rendering language: ${art.renderingMedium}. Palette: ${art.palette.join(", ")}. Lighting: ${art.lighting}.`,
    `Character treatment: ${exact.concept.characterTreatment || art.characterLanguage}. Environment treatment: ${exact.concept.environmentTreatment || art.environmentLanguage}.`,
    `Composition: ${exact.concept.composition || art.composition}. Materials: ${exact.concept.materials.join(", ") || art.materials.join(", ")}. Motifs: ${exact.concept.motifs.join(", ") || art.motifs.join(", ")}.`,
    `Controlled concept direction: ${exact.concept.styleContract}.`,
    `Exclude: ${[...new Set([...art.exclusions, "generic sci-fi concept art", "fantasy magic glow", "soft pastel anime sunset", "warm painterly realism", "random galaxy wallpaper", "collage", "contact sheet", "storyboard panels", "typography", "captions", "logos", "watermarks", "borders", "timestamps"])].join(", ")}.`,
    "Output one coherent image filling the full frame with no document chrome or written text.",
  ].join(" ");
}

export function sceneBuilderStyleProofRunInputPlan(
  source: SceneBuilderStyleProofSourceSnapshot,
  runId: string,
) {
  const exact = sceneBuilderStyleProofSourceSnapshot(source);
  const extension = exact.anchor.mediaType === "image/png"
    ? "png"
    : exact.anchor.mediaType === "image/webp" ? "webp" : "jpg";
  return planWorkflowPackageRunInputLocator({
    runId,
    role: "source-image",
    ordinal: 0,
    sha256: exact.anchor.sha256,
    extension,
  });
}

export function sceneBuilderStyleProofOutputPrefix(source: SceneBuilderStyleProofSourceSnapshot, runId: string): string {
  if (!UUID_V4.test(runId)) throw new SceneBuilderStyleProofContractError("invalid-source", "Style Proof Run id must be a UUID v4.");
  const exact = sceneBuilderStyleProofSourceSnapshot(source);
  return `scene-builder/style-proofs/${exact.projectId}/${exact.sessionId}/${runId}`;
}

function bindingMap(bindings: readonly WorkflowPackageBinding[]): Map<string, unknown> {
  const ids = bindings.map((binding) => binding.slotId);
  if (ids.length !== BINDING_IDS.length || BINDING_IDS.some((slot) => !ids.includes(slot))) {
    throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof must bind exactly referenceImage, prompt, seed, width, height, and outputPrefix.");
  }
  return new Map(bindings.map((binding) => [binding.slotId, binding.value]));
}

export function assertSceneBuilderStyleProofPayload(value: unknown): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof payload is malformed.", { cause: error });
  }
  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256
    || payload.evidenceEpoch !== SCENE_BUILDER_STYLE_PROOF_EVIDENCE_EPOCH
    || payload.resource.type !== SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE
    || payload.recipe.id !== SCENE_BUILDER_STYLE_PROOF_RECIPE_ID
    || payload.recipe.version !== SCENE_BUILDER_STYLE_PROOF_RECIPE_VERSION
    || payload.package.artifactId !== SCENE_BUILDER_STYLE_PROOF_PACKAGE_ID
    || payload.package.expectedRevisionId !== SCENE_BUILDER_STYLE_PROOF_PACKAGE_REVISION
    || payload.engine !== "qwen-image-edit"
    || payload.output.role !== SCENE_BUILDER_STYLE_PROOF_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof Recipe identity is unsupported.");
  const source = sceneBuilderStyleProofSourceSnapshot(payload.resource.sourceSnapshot);
  if (
    payload.resource.id !== sceneBuilderStyleProofResourceId(source.projectId, source.sessionId, source.concept.sha256)
    || payload.resource.sourceSha256 !== sceneBuilderStyleProofSourceSha256(source)
  ) throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof resource identity is inconsistent.");
  const intent = record(payload.intent);
  if (
    !intent || !exactKeys(intent, INTENT_KEYS)
    || intent.conceptSha256 !== source.concept.sha256
    || intent.anchorSha256 !== source.anchor.sha256
    || typeof intent.proofSetId !== "string" || !UUID_V4.test(intent.proofSetId)
  ) {
    throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof intent is inconsistent.");
  }
  if (intent.seed !== null && (!Number.isSafeInteger(intent.seed) || (intent.seed as number) < 0 || (intent.seed as number) > SCENE_BUILDER_STYLE_PROOF_MAX_SEED)) {
    throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof intent seed is invalid.");
  }
  const bindings = bindingMap(payload.bindings);
  const seed = bindings.get("seed");
  if (!Number.isSafeInteger(seed) || (seed as number) < 0 || (seed as number) > SCENE_BUILDER_STYLE_PROOF_MAX_SEED || (intent.seed !== null && intent.seed !== seed)) {
    throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof seed binding is invalid.");
  }
  if (
    bindings.get("prompt") !== sceneBuilderStyleProofPrompt(source)
    || bindings.get("width") !== source.width
    || bindings.get("height") !== source.height
  ) throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof prompt or dimensions drifted.");
  const output = bindings.get("outputPrefix");
  if (typeof output !== "string" || !output.startsWith(`scene-builder/style-proofs/${source.projectId}/${source.sessionId}/`)) {
    throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof output prefix is invalid.");
  }
  const runId = output.slice(output.lastIndexOf("/") + 1);
  if (output !== sceneBuilderStyleProofOutputPrefix(source, runId)) {
    throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof output prefix does not bind its Run.");
  }
  if (bindings.get("referenceImage") !== sceneBuilderStyleProofRunInputPlan(source, runId).selector) {
    throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof referenceImage does not bind the exact reviewed anchor bytes.");
  }
  return payload;
}

export function createSceneBuilderStyleProofPayload(input: {
  source: SceneBuilderStyleProofSourceSnapshot;
  runId: string;
  proofSetId: string;
  seed: number;
}): WorkflowPackageJobPayload {
  const source = sceneBuilderStyleProofSourceSnapshot(input.source);
  const runInput = sceneBuilderStyleProofRunInputPlan(source, input.runId);
  const bindings: WorkflowPackageBinding[] = [
    { slotId: "referenceImage", value: runInput.selector },
    { slotId: "prompt", value: sceneBuilderStyleProofPrompt(source) },
    { slotId: "seed", value: input.seed },
    { slotId: "width", value: source.width },
    { slotId: "height", value: source.height },
    { slotId: "outputPrefix", value: sceneBuilderStyleProofOutputPrefix(source, input.runId) },
  ];
  return assertSceneBuilderStyleProofPayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
    evidenceEpoch: SCENE_BUILDER_STYLE_PROOF_EVIDENCE_EPOCH,
    resource: {
      type: SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE,
      id: sceneBuilderStyleProofResourceId(source.projectId, source.sessionId, source.concept.sha256),
      sourceSnapshot: source,
      sourceSha256: sceneBuilderStyleProofSourceSha256(source),
    },
    intent: { conceptSha256: source.concept.sha256, proofSetId: input.proofSetId, seed: input.seed, anchorSha256: source.anchor.sha256 },
    recipe: { id: SCENE_BUILDER_STYLE_PROOF_RECIPE_ID, version: SCENE_BUILDER_STYLE_PROOF_RECIPE_VERSION },
    package: { artifactId: SCENE_BUILDER_STYLE_PROOF_PACKAGE_ID, expectedRevisionId: SCENE_BUILDER_STYLE_PROOF_PACKAGE_REVISION },
    bindings,
    engine: "qwen-image-edit",
    output: { role: SCENE_BUILDER_STYLE_PROOF_OUTPUT_ROLE, mediaKind: "image", cardinality: "one" },
  });
}

export function sceneBuilderStyleProofSource(payloadValue: unknown): SceneBuilderStyleProofSourceSnapshot {
  return sceneBuilderStyleProofSourceSnapshot(assertSceneBuilderStyleProofPayload(payloadValue).resource.sourceSnapshot);
}

export function assertSceneBuilderStyleProofRunIdentity(payloadValue: unknown, run: {
  id: string;
  projectId: string;
  shotId: string | null;
  stage: string | null;
  resourceType: string;
  resourceId: string;
}): void {
  const payload = assertSceneBuilderStyleProofPayload(payloadValue);
  const source = sceneBuilderStyleProofSource(payload);
  const bindings = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  if (
    run.projectId !== source.projectId
    || run.shotId !== null
    || run.stage !== null
    || run.resourceType !== SCENE_BUILDER_STYLE_PROOF_RESOURCE_TYPE
    || run.resourceId !== sceneBuilderStyleProofResourceId(source.projectId, source.sessionId, source.concept.sha256)
    || bindings.get("outputPrefix") !== sceneBuilderStyleProofOutputPrefix(source, run.id)
    || bindings.get("referenceImage") !== sceneBuilderStyleProofRunInputPlan(source, run.id).selector
  ) throw new SceneBuilderStyleProofContractError("invalid-payload", "Style Proof indexed Run identity is inconsistent.");
}
