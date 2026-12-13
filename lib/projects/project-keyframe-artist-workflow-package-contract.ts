import "server-only";

import { stableJsonSha256, sha256Hex } from "@/lib/comfy/template-parity";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { Z_IMAGE_TURBO_MODEL_MANIFEST } from "@/lib/comfy/z-image-turbo";
import {
  FLUX2_KLEIN_4B_MODEL_MANIFEST, FLUX2_KLEIN_4B_PACKAGE_ID, FLUX2_KLEIN_4B_PACKAGE_REVISION,
  FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST, FLUX2_KLEIN_BASE_4B_PACKAGE_ID, FLUX2_KLEIN_BASE_4B_PACKAGE_REVISION,
  FLUX2_KLEIN_BASE_4B_CARD_MODEL_MANIFEST, FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_ID, FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_REVISION,
} from "@/lib/comfy/flux2-klein-4b";
import {
  FLUX2_KLEIN_4B_EDIT_PACKAGE_ID, FLUX2_KLEIN_4B_EDIT_PACKAGE_REVISION,
  FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_PACKAGE_ID, FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_PACKAGE_REVISION,
  FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_PACKAGE_ID, FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_PACKAGE_REVISION,
  FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID, FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_REVISION,
  FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID, FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_REVISION,
  FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_PACKAGE_ID, FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_PACKAGE_REVISION,
  FLUX2_KLEIN_BASE_4B_CARD_EDIT_PACKAGE_ID, FLUX2_KLEIN_BASE_4B_CARD_EDIT_PACKAGE_REVISION,
  FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_PACKAGE_ID, FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_PACKAGE_REVISION,
  FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_PACKAGE_ID, FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_PACKAGE_REVISION,
} from "@/lib/comfy/flux2-klein-4b-edit";
import { isStillEngine, type StillEngine } from "@/lib/projects/still-engine";
import { planWorkflowPackageRunInputLocator } from "@/lib/comfy/workflow-package-run-input-plan";
import {
  PROJECT_KEYFRAME_PACKAGE_ID, PROJECT_KEYFRAME_PACKAGE_REVISION,
  PROJECT_KEYFRAME_RESOURCE_TYPE, PROJECT_KEYFRAME_OUTPUT_ROLE,
  PROJECT_KEYFRAME_MAX_SEED, PROJECT_KEYFRAME_MIN_DIMENSION,
  PROJECT_KEYFRAME_MAX_DIMENSION, PROJECT_KEYFRAME_DIMENSION_MULTIPLE,
  PROJECT_KEYFRAME_MAX_PIXELS,
} from "@/lib/projects/project-keyframe-workflow-package-contract";
import {
  parsedPriorMedia, parsedClaimState, projectKeyframeOwnershipFacts,
  type ProjectKeyframePriorMedia, type ProjectKeyframeClaimState,
} from "@/lib/projects/project-keyframe-workflow-package-snapshot";
import { parseStillDirection, type StillDirection } from "@/lib/projects/artist-still-direction";
import { stillDirectionRevision, stillDirectionInputConflict } from "@/lib/projects/artist-still-direction-authority";
import { WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION, parseWorkflowPackageJobPayload, type WorkflowPackageJobPayload } from "@/lib/projects/workflow-package-job-contract";
import type { Project, Shot } from "@/lib/projects/types";

export const PROJECT_KEYFRAME_ARTIST_RECIPE_ID = "project-keyframe-artist-intent" as const;
export const PROJECT_KEYFRAME_ARTIST_RECIPE_VERSION = "1" as const;
/*
 * VERSION 2 (#165) names the model that draws the still. It is written only
 * when the Shot chooses one (a FLUX.2 klein model on the DGX Spark), so every
 * default still is still a byte-identical version 1 payload and every stored
 * version 1 Run reads as it always did.
 */
export const PROJECT_KEYFRAME_ARTIST_ENGINE_RECIPE_VERSION = "2" as const;
export const PROJECT_KEYFRAME_ARTIST_RECIPE_VERSIONS = [PROJECT_KEYFRAME_ARTIST_RECIPE_VERSION, PROJECT_KEYFRAME_ARTIST_ENGINE_RECIPE_VERSION] as const;
export const PROJECT_KEYFRAME_ARTIST_EVIDENCE_EPOCH = "generation-receipt-v1:artist-still:2026-09-08" as const;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface ProjectKeyframeArtistSourceSnapshot {
  readonly version: 1 | 2;
  readonly kind: "artist-intent";
  readonly projectId: string;
  readonly shotId: string;
  readonly direction: StillDirection;
  /** Version 2 only: the model the Shot chose. Absent on version 1, which draws with the default. */
  readonly engine?: StillEngine;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly priorMedia: ProjectKeyframePriorMedia;
  readonly claimState: ProjectKeyframeClaimState;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).sort().join("\0") === [...keys].sort().join("\0");
}
/** A still source this contract refuses; its message is written for the artist (P0 #18). */
export class ProjectKeyframeArtistContractError extends Error {
  constructor(message: string) { super(message); this.name = "ProjectKeyframeArtistContractError"; }
}
function invalid(message: string): never { throw new ProjectKeyframeArtistContractError(`Artist still contract: ${message}`); }

/** Historical payloads parse their stored direction; no current project or composer participates. */
export function parseProjectKeyframeArtistSourceSnapshot(value: unknown): ProjectKeyframeArtistSourceSnapshot {
  const source = record(structuredClone(value));
  const direction = parseStillDirection(source?.direction);
  const v1Keys = ["version", "kind", "projectId", "shotId", "direction", "seed", "width", "height", "priorMedia", "claimState"];
  if (!source
    || !(source.version === 1 ? exactKeys(source, v1Keys) : source.version === 2 && exactKeys(source, [...v1Keys, "engine"]) && isStillEngine(source.engine))
    || source.kind !== "artist-intent"
    || typeof source.projectId !== "string" || !SAFE_ID.test(source.projectId)
    || typeof source.shotId !== "string" || !SAFE_ID.test(source.shotId)
    || !direction || direction.revision !== stillDirectionRevision(direction)) invalid("invalid source or accepted direction revision.");
  if (!Number.isSafeInteger(source.seed) || (source.seed as number) < 0 || (source.seed as number) > PROJECT_KEYFRAME_MAX_SEED
    || ![source.width, source.height].every(value => Number.isSafeInteger(value)
      && (value as number) >= PROJECT_KEYFRAME_MIN_DIMENSION && (value as number) <= PROJECT_KEYFRAME_MAX_DIMENSION
      && (value as number) % PROJECT_KEYFRAME_DIMENSION_MULTIPLE === 0)
    || (source.width as number) * (source.height as number) > PROJECT_KEYFRAME_MAX_PIXELS) invalid("invalid seed or canvas.");
  const priorMedia = parsedPriorMedia(source.priorMedia);
  const claimState = parsedClaimState(source.claimState);
  if (!priorMedia || !claimState) invalid("invalid prior media or claim state.");
  return Object.freeze({ version: source.version as 1 | 2, kind: "artist-intent", projectId: source.projectId, shotId: source.shotId,
    direction, ...(source.version === 2 ? { engine: source.engine as StillEngine } : {}),
    seed: source.seed as number, width: source.width as number, height: source.height as number, priorMedia, claimState });
}

export function createProjectKeyframeArtistSourceSnapshot(project: Project, shot: Shot): ProjectKeyframeArtistSourceSnapshot {
  const direction = parseStillDirection(shot.stillDirection);
  if (!direction) invalid("Review and accept the still direction first.");
  const conflict = stillDirectionInputConflict(project, shot, direction);
  if (conflict) invalid(conflict);
  return parseProjectKeyframeArtistSourceSnapshot({ version: shot.stillEngine ? 2 : 1, kind: "artist-intent", projectId: project.id, shotId: shot.id,
    direction, ...(shot.stillEngine ? { engine: shot.stillEngine } : {}),
    seed: shot.seed, width: shot.width, height: shot.height, ...projectKeyframeOwnershipFacts(shot) });
}

export function projectKeyframeArtistSourceSha256(value: unknown): string {
  const { claimState: _claimState, ...facts } = parseProjectKeyframeArtistSourceSnapshot(value);
  return stableJsonSha256(facts);
}

/*
 * The klein packages by model and image count: text-to-image for words only,
 * then the one-, two- and three-image edit graphs. The index IS the image
 * count, so this table is read with `inputs.length` directly rather than with a
 * ladder of ternaries -- the ladder is what silently clamped a third image onto
 * the two-image graph before 2026-09-19.
 */
const KLEIN_STILL_PACKAGES: Readonly<Record<StillEngine, readonly { artifactId: string; expectedRevisionId: string }[]>> = Object.freeze({
  "flux2-klein": [
    { artifactId: FLUX2_KLEIN_4B_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_4B_PACKAGE_REVISION },
    { artifactId: FLUX2_KLEIN_4B_EDIT_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_4B_EDIT_PACKAGE_REVISION },
    { artifactId: FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_4B_EDIT_TWO_REFERENCE_PACKAGE_REVISION },
    { artifactId: FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_4B_EDIT_THREE_REFERENCE_PACKAGE_REVISION },
  ],
  "flux2-klein-base": [
    { artifactId: FLUX2_KLEIN_BASE_4B_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_PACKAGE_REVISION },
    { artifactId: FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_REVISION },
    { artifactId: FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_EDIT_TWO_REFERENCE_PACKAGE_REVISION },
    { artifactId: FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_EDIT_THREE_REFERENCE_PACKAGE_REVISION },
  ],
  /* The model card's sampler and the vendor pipeline's lanczos references; the same weights, slots and image order. */
  "flux2-klein-base-card": [
    { artifactId: FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_CARD_PACKAGE_REVISION },
    { artifactId: FLUX2_KLEIN_BASE_4B_CARD_EDIT_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_CARD_EDIT_PACKAGE_REVISION },
    { artifactId: FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_CARD_EDIT_TWO_REFERENCE_PACKAGE_REVISION },
    { artifactId: FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_CARD_EDIT_THREE_REFERENCE_PACKAGE_REVISION },
  ],
});

/*
 * THE WEIGHTS EACH CHOSEN ENGINE LOADS, keyed by engine so the compiler makes
 * every engine name one. This was a ternary over the two engine names that fell
 * through to the QWEN manifest for anything else, so a third klein engine would
 * have carried Qwen's weights as its evidence while klein's graph ran. A Record
 * over `StillEngine` cannot omit one.
 */
const KLEIN_STILL_MODEL_MANIFESTS: Readonly<Record<StillEngine, typeof FLUX2_KLEIN_4B_MODEL_MANIFEST>> = Object.freeze({
  "flux2-klein": FLUX2_KLEIN_4B_MODEL_MANIFEST,
  "flux2-klein-base": FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST,
  "flux2-klein-base-card": FLUX2_KLEIN_BASE_4B_CARD_MODEL_MANIFEST,
});

/**
 * THE SAME KLEIN TABLES, FOR A STILL THAT IS NOT A SHOT'S (the Film outfit preview, 2026-12-06): one resolver for which
 * pinned package draws a klein still with this many images and which weights it loads, so a preview and a shot still
 * of the same engine and image count run the same graph. Refuses an image count with no graph rather than clamping.
 */
export function kleinStillPackageFor(engine: StillEngine, imageCount: number): { artifactId: string; expectedRevisionId: string } {
  const chosen = KLEIN_STILL_PACKAGES[engine][imageCount];
  if (!chosen) throw new Error(`No ${engine} still package conditions on ${imageCount} images.`);
  return chosen;
}
export function kleinStillModelManifest(engine: StillEngine): typeof FLUX2_KLEIN_4B_MODEL_MANIFEST {
  return KLEIN_STILL_MODEL_MANIFESTS[engine];
}

/**
 * The ABSENT engine's packages, by image count: Z-Image for words only, then
 * Qwen's one- and two-image edit graphs. There is no three-image graph in this
 * family, and index 3 being absent is what refuses one.
 *
 * Exported so a host gate can ask which package an absent engine would resolve
 * to. `stillEngineHardwareRefusal` cannot: it looks the engine up in
 * `STILL_ENGINES`, finds nothing for `undefined`, and returns null -- so it can
 * only ever refuse klein. That hole is how Qwen stayed admissible on the Spark
 * after the owner scoped it off on 2026-09-23.
 */
/*
 * A FUNCTION, NOT A CONST, because this module and
 * `project-keyframe-workflow-package-contract` import each other:
 * `PROJECT_KEYFRAME_PACKAGE_ID` is still in its temporal dead zone while this
 * module's top level runs, so a frozen array here throws
 * "Cannot access 'PROJECT_KEYFRAME_PACKAGE_ID' before initialization" at import
 * and takes eight unrelated suites down with it. The ternary this replaced
 * happened to be lazy by being inside the function; the table has to say so.
 */
export function defaultStillPackages(): readonly { artifactId: string; expectedRevisionId: string }[] {
  return [
    { artifactId: PROJECT_KEYFRAME_PACKAGE_ID, expectedRevisionId: PROJECT_KEYFRAME_PACKAGE_REVISION },
    { artifactId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID, expectedRevisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION },
    { artifactId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID, expectedRevisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION },
  ];
}

export function projectKeyframeArtistPackageFor(source: ProjectKeyframeArtistSourceSnapshot) {
  if (source.engine) {
    const byImageCount = KLEIN_STILL_PACKAGES[source.engine];
    const chosen = byImageCount[source.direction.inputs.length];
    if (!chosen) {
      // Refuse rather than clamp. Binding three images to the two-image graph
      // would drop Image 3 silently, which is the class of defect this whole
      // lane's parity system exists to prevent.
      throw new Error(
        `No ${source.engine} still package conditions on ${source.direction.inputs.length} images.`,
      );
    }
    return chosen;
  }
  /*
   * THE DEFAULT FAMILY, READ BY IMAGE COUNT FOR THE SAME REASON KLEIN IS.
   *
   * This was a ternary -- one image chose the one-reference Qwen graph and
   * "otherwise" chose the two-reference one -- so THREE images silently
   * selected the TWO-image package while `exactPayload` went on emitting a
   * `thirdReferenceImage` binding. The failure was loud but misleading: the
   * compiler threw `unknown-binding`, surfacing as "The pinned still package is
   * unavailable", which reads as a broken package rather than as a combination
   * that has no graph. The klein branch above was converted to a table on
   * 2026-09-19 for exactly this; the default branch kept the ladder.
   *
   * The index IS the image count. A missing entry refuses by name instead of
   * clamping, so a producer is told there is no three-image graph in this
   * family rather than being told their package is broken.
   */
  const chosen = defaultStillPackages()[source.direction.inputs.length];
  if (!chosen) {
    throw new Error(
      `No default still package conditions on ${source.direction.inputs.length} images. Choose a still model that does.`,
    );
  }
  return chosen;
}

/*
 * Run-input roles BY INDEX, matching the packages' Declared Artifacts.
 *
 * This was `index === 0 ? "source-image" : "second-source-image"`, which gave
 * Image 2 and Image 3 the SAME role at the same ordinal once a third image
 * could exist. Two staged inputs then planned the same locator and the whole
 * admission died at "The selected input bytes could not be frozen for this
 * still Run" -- a freeze error for what was really a naming collision. The
 * sibling ternary over slot ids had the same shape and the same fix.
 */
const ARTIST_INPUT_ROLES = ["source-image", "second-source-image", "third-source-image"] as const;

export function projectKeyframeArtistRunInputPlans(input: { runId: string; source: ProjectKeyframeArtistSourceSnapshot }) {
  if (!UUID.test(input.runId)) invalid("Run id must be a canonical UUID v4.");
  return input.source.direction.inputs.map((source, index) => {
    const extension = source.ref.filename.split(".").at(-1)?.toLowerCase();
    if (!extension || !["png", "jpg", "jpeg", "webp"].includes(extension)) invalid("reference must be a supported still image file.");
    const role = ARTIST_INPUT_ROLES[index];
    if (!role) invalid(`no still input role is declared for reference ${index + 1}.`);
    return planWorkflowPackageRunInputLocator({ runId: input.runId, role,
      ordinal: 0, sha256: source.sha256, extension });
  });
}

function exactPayload(source: ProjectKeyframeArtistSourceSnapshot, runId: string) {
  const plans = projectKeyframeArtistRunInputPlans({ source, runId });
  return {
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    evidenceEpoch: PROJECT_KEYFRAME_ARTIST_EVIDENCE_EPOCH,
    resource: { type: PROJECT_KEYFRAME_RESOURCE_TYPE, id: source.shotId, sourceSnapshot: source, sourceSha256: projectKeyframeArtistSourceSha256(source) },
    intent: { projectId: source.projectId, shotId: source.shotId, directionRevision: source.direction.revision,
      exactInstructionSha256: sha256Hex(source.direction.exactInstruction), acceptedAt: source.direction.acceptedAt },
    recipe: { id: PROJECT_KEYFRAME_ARTIST_RECIPE_ID, version: source.engine ? PROJECT_KEYFRAME_ARTIST_ENGINE_RECIPE_VERSION : PROJECT_KEYFRAME_ARTIST_RECIPE_VERSION },
    package: projectKeyframeArtistPackageFor(source),
    bindings: [
      ...(plans[0] ? [{ slotId: "referenceImage", value: plans[0].selector }] : []),
      { slotId: "prompt", value: source.direction.exactInstruction },
      { slotId: "seed", value: source.seed }, { slotId: "width", value: source.width }, { slotId: "height", value: source.height },
      { slotId: "outputPrefix", value: `keyframe/projects/${source.projectId}/shots/${source.shotId}/runs/${runId}` },
      ...(plans[1] ? [{ slotId: "secondReferenceImage", value: plans[1].selector }] : []),
      ...(plans[2] ? [{ slotId: "thirdReferenceImage", value: plans[2].selector }] : []),
    ],
    /* klein is a small model: the guardian's z-image family, with or without images. */
    engine: source.engine ? "z-image" : plans.length ? "qwen-image-edit" : "z-image",
    output: { role: PROJECT_KEYFRAME_OUTPUT_ROLE, mediaKind: "image", cardinality: "one" },
    modelManifest: source.engine ? KLEIN_STILL_MODEL_MANIFESTS[source.engine]
      : plans.length ? QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST : Z_IMAGE_TURBO_MODEL_MANIFEST,
  };
}

/** Rebuild only declared bindings from immutable accepted bytes, never creative prose. */
export function assertProjectKeyframeArtistWorkflowPackagePayload(value: unknown, expected?: { runId: string; projectId: string; shotId: string }): WorkflowPackageJobPayload {
  const payload = parseWorkflowPackageJobPayload(value);
  const source = parseProjectKeyframeArtistSourceSnapshot(payload.resource.sourceSnapshot);
  const prefix = payload.bindings.find(binding => binding.slotId === "outputPrefix")?.value;
  const runId = expected?.runId ?? (typeof prefix === "string" ? prefix.split("/").at(-1) ?? "" : "");
  if (expected && (source.projectId !== expected.projectId || source.shotId !== expected.shotId)) invalid("indexed Run scope disagrees with source.");
  if (stableJsonSha256(payload) !== stableJsonSha256(exactPayload(source, runId))) invalid("payload differs from exact accepted instruction, inputs, package, or Run scope.");
  return payload;
}

export function createProjectKeyframeArtistWorkflowPackagePayload(input: { runId: string; source: ProjectKeyframeArtistSourceSnapshot }): WorkflowPackageJobPayload {
  const source = parseProjectKeyframeArtistSourceSnapshot(input.source);
  return assertProjectKeyframeArtistWorkflowPackagePayload(exactPayload(source, input.runId), { runId: input.runId, projectId: source.projectId, shotId: source.shotId });
}

export function assertProjectKeyframeArtistWorkflowPackageRunIdentity(payload: WorkflowPackageJobPayload,
  run: { id: string; projectId: string; shotId: string | null; stage: string | null; resourceType: string; resourceId: string }): void {
  if (run.shotId === null || run.stage !== "keyframe" || run.resourceType !== PROJECT_KEYFRAME_RESOURCE_TYPE || run.resourceId !== run.shotId) invalid("indexed Run resource or stage disagrees.");
  assertProjectKeyframeArtistWorkflowPackagePayload(payload, { runId: run.id, projectId: run.projectId, shotId: run.shotId });
}
