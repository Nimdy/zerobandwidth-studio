import "server-only";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import {
  FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST,
  FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_REVISION,
} from "@/lib/comfy/flux2-klein-4b-edit";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { workflowPackageRunsOn } from "@/lib/system/hardware/workflow-hosts";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import { WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE } from "@/lib/comfy/workflow-package-run-input-plan";
import {
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import type { CharacterConfig, ComfyRef } from "@/lib/projects/types";

export const CHARACTER_LOOK_RESOURCE_TYPE = "character-look" as const;
export const CHARACTER_LOOK_EVIDENCE_EPOCH =
  "generation-receipt-v1:character-look:2026-07-18";
export const CHARACTER_LOOK_RECIPE_ID = "character-look-preview" as const;
export const CHARACTER_LOOK_RECIPE_VERSION = "1" as const;
export const CHARACTER_LOOK_OUTPUT_ROLE = "generated-image" as const;
export const CHARACTER_LOOK_SOURCE_VERSION = 1 as const;
export const CHARACTER_LOOK_MAX_SEED = 2_147_483_647;
export const CHARACTER_LOOK_OUTPUT_NAMESPACE = "character-look-previews";

const SHA256 = /^[a-f0-9]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const SOURCE_KEYS = [
  "version",
  "characterId",
  "lookId",
  "plan",
  "headshot",
  "fullBody",
  "currentImage",
] as const;
const PLAN_KEYS = ["name", "description", "config"] as const;
const ARTIFACT_KEYS = ["ref", "sha256", "byteLength"] as const;
const REF_KEYS = ["filename", "subfolder", "type"] as const;
const INTENT_KEYS = [
  "planSha256",
  "headshotSha256",
  "fullBodySha256",
  "currentImageSha256",
  "seed",
] as const;
const BINDING_IDS = [
  "referenceImage",
  "wardrobeImage",
  "prompt",
  "seed",
  "outputPrefix",
] as const;

/*
 * THE DGX SPARK'S LOOK LANE (owner 2026-09-29: "we need to create the look plans and wire it correctly
 * for the Canvas Studio protecting the 5090 lane"). Every Qwen package was scoped to the 5090 on
 * 2026-09-23, and a look had no other lane, so on the Spark a look could not be drawn at all. This is
 * that lane: FLUX.2 klein base's two-reference edit, which takes the same two pictures. It is its own
 * Recipe beside Qwen's (which is unchanged, byte for byte, and still the only lane on a machine that
 * runs Qwen): image 1 is the Full Body (the picture that is re-dressed, keeping the body, pose and
 * framing), image 2 the Headshot (the face), at the klein managed views' 1216x1632 canvas. Its words
 * say only what should be there: a negation in a klein prompt injects the word it negates
 * (MEASURED_REFERENCE §8w), so the Qwen Recipe's "Do not add text..." has no place in it; and both
 * pictures are named, since a two-reference klein edit whose words name no picture drew the cast as
 * framed pictures (§8k and the "Put a character in" study). A new lane, unmeasured until its first
 * reviewed looks: the owner's review of each Run is its qualification.
 */
export const CHARACTER_LOOK_KLEIN_RECIPE_ID = "character-look-klein" as const;
export const CHARACTER_LOOK_KLEIN_RECIPE_VERSION = "1" as const;
export const CHARACTER_LOOK_KLEIN_CANVAS = Object.freeze({ width: 1216, height: 1632 });
const KLEIN_BINDING_IDS = [
  "referenceImage",
  "secondReferenceImage",
  "prompt",
  "seed",
  "width",
  "height",
  "outputPrefix",
] as const;

export type CharacterLookEngine = "qwen-image-edit" | "flux2-klein-base";

/** The lane one machine draws a look with: Qwen wherever Qwen runs (the 5090's lane, unchanged), klein where only klein does (the Spark). */
export function characterLookEngineOn(hardwareProfileId: string | null | undefined): CharacterLookEngine {
  if (workflowPackageRunsOn(QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID, hardwareProfileId)) return "qwen-image-edit";
  if (workflowPackageRunsOn(FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID, hardwareProfileId)) return "flux2-klein-base";
  return "qwen-image-edit";
}

/** The pinned package a look lane compiles. */
export function characterLookPackage(engine: CharacterLookEngine): { readonly artifactId: string; readonly expectedRevisionId: string } {
  return engine === "flux2-klein-base"
    ? { artifactId: FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_REVISION }
    : { artifactId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID, expectedRevisionId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION };
}

export interface CharacterLookPlanSnapshot {
  readonly name: string;
  readonly description: string;
  readonly config: Readonly<CharacterConfig>;
}

export interface CharacterLookArtifactSnapshot {
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
}

export interface CharacterLookSourceSnapshot {
  readonly version: typeof CHARACTER_LOOK_SOURCE_VERSION;
  readonly characterId: string;
  readonly lookId: string;
  readonly plan: CharacterLookPlanSnapshot;
  readonly headshot: CharacterLookArtifactSnapshot;
  readonly fullBody: CharacterLookArtifactSnapshot;
  readonly currentImage: CharacterLookArtifactSnapshot | null;
}

export class CharacterLookWorkflowPackageContractError extends Error {
  readonly code: "invalid-source" | "invalid-payload";

  constructor(
    code: CharacterLookWorkflowPackageContractError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "CharacterLookWorkflowPackageContractError";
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
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function requiredText(value: unknown, label: string): string {
  if (
    typeof value !== "string"
    || value.trim().length === 0
    || value.length > 4_000
  ) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-source",
      `${label} must be non-blank text of at most 4,000 characters.`,
    );
  }
  return value.trim();
}

function safeRef(value: unknown, label: string): ComfyRef {
  const ref = record(value);
  if (
    !ref
    || !exactKeys(ref, REF_KEYS)
    || typeof ref.filename !== "string"
    || ref.filename.length === 0
    || ref.filename.includes("/")
    || ref.filename.includes("\\")
    || ref.filename.includes("..")
    || typeof ref.subfolder !== "string"
    || ref.subfolder.includes("\\")
    || ref.subfolder.split("/").some((segment) => segment === "..")
    || (ref.type !== "input" && ref.type !== "output")
  ) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-source",
      `${label} must be a safe local ComfyUI image reference.`,
    );
  }
  return Object.freeze({
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: ref.type,
  });
}

function artifactSnapshot(
  value: unknown,
  label: string,
): CharacterLookArtifactSnapshot {
  const artifact = record(value);
  if (
    !artifact
    || !exactKeys(artifact, ARTIFACT_KEYS)
    || typeof artifact.sha256 !== "string"
    || !SHA256.test(artifact.sha256)
    || !Number.isSafeInteger(artifact.byteLength)
    || (artifact.byteLength as number) < 1
  ) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-source",
      `${label} must bind one exact non-empty image artifact.`,
    );
  }
  return Object.freeze({
    ref: safeRef(artifact.ref, `${label}.ref`),
    sha256: artifact.sha256,
    byteLength: artifact.byteLength as number,
  });
}

function planSnapshot(value: unknown): CharacterLookPlanSnapshot {
  const plan = record(value);
  const config = record(plan?.config);
  if (!plan || !exactKeys(plan, PLAN_KEYS) || !config) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-source",
      "Character Look source must contain one exact plan.",
    );
  }
  const normalizedConfig: CharacterConfig = {};
  for (const [key, field] of Object.entries(config)) {
    if (
      typeof field !== "string"
      || field.length > 1_000
      || key.length === 0
      || key.length > 100
    ) {
      throw new CharacterLookWorkflowPackageContractError(
        "invalid-source",
        "Character Look plan config must contain only bounded text fields.",
      );
    }
    normalizedConfig[key as keyof CharacterConfig] = field.trim();
  }
  return Object.freeze({
    name: requiredText(plan.name, "Character Look name"),
    description: requiredText(plan.description, "Character Look description"),
    config: Object.freeze(normalizedConfig),
  });
}

/** Normalize one exact Look Plan + current baseline byte identity snapshot. */
export function characterLookSourceSnapshot(
  value: unknown,
): CharacterLookSourceSnapshot {
  const source = record(value);
  if (
    !source
    || !exactKeys(source, SOURCE_KEYS)
    || source.version !== CHARACTER_LOOK_SOURCE_VERSION
  ) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-source",
      "Character Look source snapshot is malformed.",
    );
  }
  const characterId = requiredText(source.characterId, "characterId");
  const lookId = requiredText(source.lookId, "lookId");
  return Object.freeze({
    version: CHARACTER_LOOK_SOURCE_VERSION,
    characterId,
    lookId,
    plan: planSnapshot(source.plan),
    headshot: artifactSnapshot(source.headshot, "Front Headshot"),
    fullBody: artifactSnapshot(source.fullBody, "Front Full-Body"),
    currentImage: source.currentImage === null
      ? null
      : artifactSnapshot(source.currentImage, "current Look image"),
  });
}

export function characterLookResourceId(
  characterId: string,
  lookId: string,
): string {
  return `${requiredText(characterId, "characterId")}:${requiredText(lookId, "lookId")}`;
}

export function characterLookPlanSha256(plan: CharacterLookPlanSnapshot): string {
  return stableJsonSha256(planSnapshot(plan));
}

export function characterLookSourceSha256(
  source: CharacterLookSourceSnapshot,
): string {
  return stableJsonSha256(characterLookSourceSnapshot(source));
}

/** Exact Recipe text. The user-authored Look name is omitted to reduce text leakage. */
export function characterLookPrompt(plan: CharacterLookPlanSnapshot): string {
  const exact = planSnapshot(plan);
  return [
    "Use Image 1 as the exact face and identity authority.",
    "Use Image 2 as the exact body proportions, full-body framing, pose, hair length, and silhouette authority.",
    `Change only the wardrobe and styling to: ${exact.description}.`,
    "Keep the same person, face, skin tone, hair, body, pose, camera angle, and full-body studio composition.",
    "Show one centered standing person from head to feet against a plain neutral studio background.",
    "Do not add text, letters, words, logos, captions, watermarks, labels, borders, panels, or a collage.",
  ].join(" ");
}

/**
 * The klein lane's words: the artist's wardrobe description, verbatim, inside a Recipe sentence that
 * names both pictures and says only what should be there (see CHARACTER_LOOK_KLEIN_RECIPE_ID). "the
 * person" names no kind of being, so a light-being is not turned into a man by the words.
 */
export function characterLookKleinPrompt(plan: CharacterLookPlanSnapshot): string {
  const exact = planSnapshot(plan);
  return [
    "Image 1 shows the person to dress.",
    `Change only the clothes and styling of the person in image 1 to: ${exact.description}.`,
    "Keep the face of the person in image 2, and keep the body, proportions, pose, hair, camera angle and plain studio ground of image 1.",
    "One person, standing, seen from head to feet, centred in the frame.",
  ].join(" ");
}

/** The words a look Run binds on its engine. */
export function characterLookPromptFor(engine: CharacterLookEngine, plan: CharacterLookPlanSnapshot): string {
  return engine === "flux2-klein-base" ? characterLookKleinPrompt(plan) : characterLookPrompt(plan);
}

/** Which lane drew a look Run, from its payload's Recipe: the studio says so beside the result. */
export function characterLookPayloadEngine(payload: WorkflowPackageJobPayload): CharacterLookEngine {
  return payload.recipe.id === CHARACTER_LOOK_KLEIN_RECIPE_ID ? "flux2-klein-base" : "qwen-image-edit";
}

export function characterLookOutputPrefix(runId: string): string {
  if (!UUID_V4.test(runId)) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-source",
      "Character Look Run id must be a canonical UUID v4.",
    );
  }
  return `${CHARACTER_LOOK_OUTPUT_NAMESPACE}/${runId}`;
}

function validSeed(value: unknown): value is number {
  return Number.isSafeInteger(value)
    && (value as number) >= 0
    && (value as number) <= CHARACTER_LOOK_MAX_SEED;
}

function bindingMap(bindings: readonly WorkflowPackageBinding[], expected: readonly string[] = BINDING_IDS): Map<string, unknown> {
  const ids = bindings.map((binding) => binding.slotId);
  if (
    ids.length !== expected.length
    || expected.some((id) => !ids.includes(id))
  ) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-payload",
      `Character Look Workflow Package must bind exactly ${expected.join(", ")}.`,
    );
  }
  return new Map(bindings.map((binding) => [binding.slotId, binding.value]));
}

function runOwnedSelector(value: unknown): value is string {
  return typeof value === "string"
    && value.startsWith(`${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/`)
    && !value.includes("..")
    && !value.includes("\\");
}

/** Strict immutable payload authority for admission and worker execution. */
export function assertCharacterLookWorkflowPackagePayload(
  value: unknown,
): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-payload",
      "Character Look Workflow Package payload is malformed.",
      { cause: error },
    );
  }
  if (payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-payload",
      "Character Look Recipe, package revision, model bytes, engine, or output identity is unsupported.",
    );
  }
  const klein = payload.recipe.id === CHARACTER_LOOK_KLEIN_RECIPE_ID;
  const laneMatches = klein
    ? payload.recipe.version === CHARACTER_LOOK_KLEIN_RECIPE_VERSION
      && payload.modelManifest.manifestSha256 === FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST.manifestSha256
      && stableJsonSha256(payload.modelManifest) === stableJsonSha256(FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST)
      && payload.package.artifactId === FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID
      && payload.package.expectedRevisionId === FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_REVISION
      // The guardian's model family for klein, as the klein views and the still lane write it.
      && payload.engine === "z-image"
    : payload.modelManifest.manifestSha256 === QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256
      && stableJsonSha256(payload.modelManifest) === stableJsonSha256(QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST)
      && payload.recipe.id === CHARACTER_LOOK_RECIPE_ID
      && payload.recipe.version === CHARACTER_LOOK_RECIPE_VERSION
      && payload.package.artifactId === QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID
      && payload.package.expectedRevisionId === QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION
      && payload.engine === "qwen-image-edit";
  if (
    !laneMatches
    || payload.evidenceEpoch !== CHARACTER_LOOK_EVIDENCE_EPOCH
    || payload.resource.type !== CHARACTER_LOOK_RESOURCE_TYPE
    || payload.output.role !== CHARACTER_LOOK_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-payload",
      "Character Look Recipe, package revision, model bytes, engine, or output identity is unsupported.",
    );
  }

  let source: CharacterLookSourceSnapshot;
  try {
    source = characterLookSourceSnapshot(payload.resource.sourceSnapshot);
  } catch (error) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-payload",
      "Character Look source snapshot is invalid.",
      { cause: error },
    );
  }
  if (
    payload.resource.id !== characterLookResourceId(source.characterId, source.lookId)
    || payload.resource.sourceSha256 !== characterLookSourceSha256(source)
  ) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-payload",
      "Character Look resource identity or source hash is inconsistent.",
    );
  }

  const intent = record(payload.intent);
  if (
    !intent
    || !exactKeys(intent, INTENT_KEYS)
    || intent.planSha256 !== characterLookPlanSha256(source.plan)
    || intent.headshotSha256 !== source.headshot.sha256
    || intent.fullBodySha256 !== source.fullBody.sha256
    || intent.currentImageSha256 !== (source.currentImage?.sha256 ?? null)
    || !validSeed(intent.seed)
  ) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-payload",
      "Character Look immutable intent differs from its exact plan or baselines.",
    );
  }

  const bindings = bindingMap(payload.bindings, klein ? KLEIN_BINDING_IDS : BINDING_IDS);
  if (
    !runOwnedSelector(bindings.get("referenceImage"))
    || !runOwnedSelector(bindings.get(klein ? "secondReferenceImage" : "wardrobeImage"))
    || bindings.get("prompt") !== (klein ? characterLookKleinPrompt(source.plan) : characterLookPrompt(source.plan))
    || (klein && (bindings.get("width") !== CHARACTER_LOOK_KLEIN_CANVAS.width || bindings.get("height") !== CHARACTER_LOOK_KLEIN_CANVAS.height))
    || bindings.get("seed") !== intent.seed
    || typeof bindings.get("outputPrefix") !== "string"
    || !(bindings.get("outputPrefix") as string).startsWith(
      `${CHARACTER_LOOK_OUTPUT_NAMESPACE}/`,
    )
  ) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-payload",
      "Character Look bindings differ from the exact Recipe, seed, or Run-owned inputs.",
    );
  }
  return payload;
}

/** Indexed Run identity must bind both staged inputs and output to this Run. */
export function assertCharacterLookWorkflowPackageRunIdentity(
  payloadValue: unknown,
  run: {
    readonly id: string;
    readonly projectId: string;
    readonly shotId: string | null;
    readonly stage: string | null;
    readonly resourceType: string;
    readonly resourceId: string;
  },
): void {
  const payload = assertCharacterLookWorkflowPackagePayload(payloadValue);
  const klein = payload.recipe.id === CHARACTER_LOOK_KLEIN_RECIPE_ID;
  const bindings = bindingMap(payload.bindings, klein ? KLEIN_BINDING_IDS : BINDING_IDS);
  const runInputPrefix = `${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/${run.id}/`;
  if (
    run.projectId !== "__library__"
    || run.shotId !== null
    || run.stage !== null
    || run.resourceType !== CHARACTER_LOOK_RESOURCE_TYPE
    || run.resourceType !== payload.resource.type
    || run.resourceId !== payload.resource.id
    || bindings.get("outputPrefix") !== characterLookOutputPrefix(run.id)
    || !String(bindings.get("referenceImage")).startsWith(runInputPrefix)
    || !String(bindings.get(klein ? "secondReferenceImage" : "wardrobeImage")).startsWith(runInputPrefix)
  ) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-payload",
      "Character Look indexed Run identity disagrees with its inputs or output prefix.",
    );
  }
}

export function createCharacterLookWorkflowPackagePayload(input: {
  readonly runId: string;
  readonly source: CharacterLookSourceSnapshot;
  readonly seed: number;
  readonly referenceImageSelector: string;
  readonly wardrobeImageSelector: string;
  /** Omitted: Qwen, exactly as before. "flux2-klein-base": the Spark's lane (referenceImageSelector is then the Full Body, image 1; wardrobeImageSelector the Headshot, image 2). */
  readonly engine?: CharacterLookEngine;
}): WorkflowPackageJobPayload {
  if (input.engine === "flux2-klein-base") return createCharacterLookKleinPayload(input);
  const source = characterLookSourceSnapshot(input.source);
  if (!validSeed(input.seed)) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-source",
      `Character Look seed must be an integer from 0 to ${CHARACTER_LOOK_MAX_SEED}.`,
    );
  }
  return assertCharacterLookWorkflowPackagePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    evidenceEpoch: CHARACTER_LOOK_EVIDENCE_EPOCH,
    resource: {
      type: CHARACTER_LOOK_RESOURCE_TYPE,
      id: characterLookResourceId(source.characterId, source.lookId),
      sourceSnapshot: source,
      sourceSha256: characterLookSourceSha256(source),
    },
    intent: {
      planSha256: characterLookPlanSha256(source.plan),
      headshotSha256: source.headshot.sha256,
      fullBodySha256: source.fullBody.sha256,
      currentImageSha256: source.currentImage?.sha256 ?? null,
      seed: input.seed,
    },
    recipe: {
      id: CHARACTER_LOOK_RECIPE_ID,
      version: CHARACTER_LOOK_RECIPE_VERSION,
    },
    package: {
      artifactId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_ID,
      expectedRevisionId: QWEN_IMAGE_EDIT_2511_TWO_REFERENCE_PACKAGE_REVISION,
    },
    bindings: [
      { slotId: "referenceImage", value: input.referenceImageSelector },
      { slotId: "wardrobeImage", value: input.wardrobeImageSelector },
      { slotId: "prompt", value: characterLookPrompt(source.plan) },
      { slotId: "seed", value: input.seed },
      { slotId: "outputPrefix", value: characterLookOutputPrefix(input.runId) },
    ],
    engine: "qwen-image-edit",
    output: {
      role: CHARACTER_LOOK_OUTPUT_ROLE,
      mediaKind: "image",
      cardinality: "one",
    },
    modelManifest: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST,
  });
}

export function characterLookWorkflowPackageSource(
  payloadValue: unknown,
): CharacterLookSourceSnapshot {
  const payload = assertCharacterLookWorkflowPackagePayload(payloadValue);
  return characterLookSourceSnapshot(payload.resource.sourceSnapshot);
}

/** The Spark's look payload: the klein two-reference edit, image 1 the Full Body, image 2 the Headshot. */
function createCharacterLookKleinPayload(input: {
  readonly runId: string;
  readonly source: CharacterLookSourceSnapshot;
  readonly seed: number;
  readonly referenceImageSelector: string;
  readonly wardrobeImageSelector: string;
}): WorkflowPackageJobPayload {
  const source = characterLookSourceSnapshot(input.source);
  if (!validSeed(input.seed)) {
    throw new CharacterLookWorkflowPackageContractError(
      "invalid-source",
      `Character Look seed must be an integer from 0 to ${CHARACTER_LOOK_MAX_SEED}.`,
    );
  }
  return assertCharacterLookWorkflowPackagePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    evidenceEpoch: CHARACTER_LOOK_EVIDENCE_EPOCH,
    resource: {
      type: CHARACTER_LOOK_RESOURCE_TYPE,
      id: characterLookResourceId(source.characterId, source.lookId),
      sourceSnapshot: source,
      sourceSha256: characterLookSourceSha256(source),
    },
    intent: {
      planSha256: characterLookPlanSha256(source.plan),
      headshotSha256: source.headshot.sha256,
      fullBodySha256: source.fullBody.sha256,
      currentImageSha256: source.currentImage?.sha256 ?? null,
      seed: input.seed,
    },
    recipe: {
      id: CHARACTER_LOOK_KLEIN_RECIPE_ID,
      version: CHARACTER_LOOK_KLEIN_RECIPE_VERSION,
    },
    package: {
      artifactId: FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID,
      expectedRevisionId: FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_REVISION,
    },
    bindings: [
      { slotId: "referenceImage", value: input.referenceImageSelector },
      { slotId: "secondReferenceImage", value: input.wardrobeImageSelector },
      { slotId: "prompt", value: characterLookKleinPrompt(source.plan) },
      { slotId: "seed", value: input.seed },
      { slotId: "width", value: CHARACTER_LOOK_KLEIN_CANVAS.width },
      { slotId: "height", value: CHARACTER_LOOK_KLEIN_CANVAS.height },
      { slotId: "outputPrefix", value: characterLookOutputPrefix(input.runId) },
    ],
    engine: "z-image",
    output: {
      role: CHARACTER_LOOK_OUTPUT_ROLE,
      mediaKind: "image",
      cardinality: "one",
    },
    modelManifest: FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST,
  });
}
