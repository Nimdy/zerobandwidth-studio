import "server-only";

import { createHash } from "node:crypto";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import {
  planWorkflowPackageRunInputLocator,
  type WorkflowPackageRunInputLocatorPlan,
} from "@/lib/comfy/workflow-package-run-input-plan";
import {
  Z_IMAGE_TURBO_MODEL_MANIFEST,
  Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256,
  Z_IMAGE_TURBO_PACKAGE_SHA256,
} from "@/lib/comfy/z-image-turbo";
import {
  FLUX2_KLEIN_4B_MODEL_MANIFEST,
  FLUX2_KLEIN_4B_PACKAGE_ID,
  FLUX2_KLEIN_4B_PACKAGE_REVISION,
  FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST,
  FLUX2_KLEIN_BASE_4B_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_PACKAGE_REVISION,
} from "@/lib/comfy/flux2-klein-4b";
import {
  Z_IMAGE_BASE_MODEL_MANIFEST,
  Z_IMAGE_BASE_PACKAGE_ID,
  Z_IMAGE_BASE_PACKAGE_REVISION,
} from "@/lib/comfy/z-image-base";
import {
  FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST,
  FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID,
  FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_REVISION,
} from "@/lib/comfy/flux2-klein-4b-edit";
import {
  FILM_SKETCH_COMPOSER_VERSIONS,
  composeFilmPlaceSketchInstruction,
  composeFilmSketchComposition,
  filmPanelSketchFactsRecord,
  filmPlaceSketchRaster,
  filmSketchPlannedSizeLine,
  parseFilmPanelSketchFacts,
  type FilmPanelDrawnSketch,
  type FilmPanelSketchFactsV1,
  type FilmSketchComposerVersion,
  type FilmSketchSize,
} from "@/lib/projects/film-board-sketch";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import type { WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import {
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  STORYBOARD_MAX_SEED,
  STORYBOARD_MAX_SKETCH_PROMPT_CHARS,
  STORYBOARD_SCENE_SETTING_MAX_CHARS,
  STORYBOARD_PANEL_HEIGHT,
  STORYBOARD_PANEL_WIDTH,
  STORYBOARD_SHOT_SIZES,
  STORYBOARD_SKETCH_FIDELITIES,
  STORYBOARD_DERIVED_SKETCH_SCAFFOLD_CHARS,
  STORYBOARD_SKETCH_MEDIA,
  STORYBOARD_SKETCH_STYLE_CLAUSE,
  STORYBOARD_SKETCH_STYLE_VERSION,
  composeStoryboardReferenceSketchInstruction,
  isStoryboardWordsSketchEngine,
  storyboardBoardSketchAnchor,
  storyboardBoardSketchEngine,
  storyboardBoardSketchFidelity,
  storyboardBoardSketchMedium,
  storyboardBoardSketchFigures,
  storyboardBoardStyleContract,
  storyboardSceneSetting,
  storyboardPanelRaster,
  storyboardSketchEngineHardwareRefusal,
  STORYBOARD_SKETCH_FIGURES,
  type StoryboardSketchFigures,
  type StoryboardBoardV1,
  type StoryboardSketchMedium,
  type StoryboardWordsSketchEngine,
  STORYBOARD_SUBJECT_PLACEMENTS,
  STORYBOARD_SUBJECT_POSTURES,
  composeStoryboardSketchPrompt,
  type StoryboardPanelV1,
} from "@/lib/projects/storyboard-board-types";
import type { StoryboardSketchFidelity } from "@/lib/projects/storyboard-board-types";
import {
  STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS,
  STORYBOARD_STYLE_CONTRACT_MAX_SKETCH_LANGUAGE,
  type StoryboardStyleContractV1,
} from "@/lib/projects/storyboard-style-contract";
import {
  storyboardPanelSourceSha256,
  storyboardPanelSourceSnapshot,
  type StoryboardPanelSourceSnapshot,
} from "@/lib/projects/storyboard-panel-contract";

/**
 * The exact, receipted contract for one panel sketch Run.
 *
 * Modelled on `item-workflow-package-contract.ts`, which is the other z-image
 * lane. FOUR DELIBERATE DIVERGENCES, each of which is a defect if copied
 * literally, and each documented where it happens:
 *
 *  1. THE REQUEST ACCEPTS NOTHING (see `parseStoryboardPanelSketchRequest`).
 *  2. THE RASTER IS PINNED, not validated against a /32 rule (see
 *     `assertPanelRaster`).
 *  3. THE PROMPT CEILING IS DERIVED, not a literal (see `MAX_BOUND_PROMPT`).
 *  4. The Run is PROJECT-scoped, not library-scoped -- that part lives in the
 *     admission server and the ledger trigger, not here.
 */

export const STORYBOARD_PANEL_SKETCH_EVIDENCE_EPOCH =
  "generation-receipt-v1:storyboard-panel-sketch:2026-08-27";
export const STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE = "storyboard-panel";
export const STORYBOARD_PANEL_SKETCH_RECIPE_ID = "storyboard-panel-sketch";
export const STORYBOARD_PANEL_SKETCH_RECIPE_VERSION = "1";
export const STORYBOARD_PANEL_SKETCH_PACKAGE_ID = "z-image-turbo";
/** The same package the item lane pins; one z-image template, one SHA. */
export const STORYBOARD_PANEL_SKETCH_PACKAGE_SHA256 = Z_IMAGE_TURBO_PACKAGE_SHA256;
export const STORYBOARD_PANEL_SKETCH_PACKAGE_REVISION =
  `${STORYBOARD_PANEL_SKETCH_PACKAGE_ID}@sha256:${STORYBOARD_PANEL_SKETCH_PACKAGE_SHA256}`;
export const STORYBOARD_PANEL_SKETCH_OUTPUT_ROLE = "generated-image";

/**
 * DIVERGENCE 3 -- DERIVED, never a literal.
 *
 * The bound prompt is the COMPOSED one: the producer's trimmed words, then
 * ". ", then the style clause. The item lane's ceiling of 2000 applies to a raw
 * box; copying it here would refuse an already-stored, already-accepted panel
 * whose prompt is at the editor's own maximum, and it would do so at ADMISSION,
 * long after the producer saved it.
 *
 * Deriving it means re-wording the style clause moves this ceiling with it,
 * instead of silently shortening what a producer is allowed to have typed.
 */
/** The longest clause any entry of a picture or fidelity table can contribute. */
function longestClause(table: readonly { readonly clause: string }[]): number {
  return table.reduce((longest, entry) => Math.max(longest, entry.clause.length), 0);
}

export const STORYBOARD_PANEL_MAX_BOUND_PROMPT =
  STORYBOARD_MAX_SKETCH_PROMPT_CHARS
  + 2
  /*
   * The board's shared style language and its own seam. Added 2026-08-27 with
   * the style contract: without it, a producer who fills BOTH a 2,000-character
   * panel prompt and a full contract is refused at ADMISSION for a limit no
   * editor ever showed them -- the exact failure the derivation above exists to
   * prevent, arriving through a second door.
   */
  + STORYBOARD_STYLE_CONTRACT_MAX_SKETCH_LANGUAGE
  + 2
  /*
   * THE THREE PANEL AXES AND THE FIDELITY CLAUSE, each with its own seam.
   *
   * Missing until 2026-08-28, and the omission was already live: the fidelity
   * clause arrived after this derivation was written, and the three picture
   * axes arrived after that, and neither pass came back here. A `loose` board
   * with all three axes set composes to 3,969 characters against a ceiling of
   * 3,542 -- so the panel the editor accepted and SAVED is refused 427
   * characters later at admission, which is the precise failure the comment
   * above says this derivation exists to prevent, arriving through a third
   * door.
   *
   * Taken from the TABLES rather than written as a number, so a longer clause
   * moves the ceiling with it. `longestClause` is exported and a test
   * brute-forces every combination against this constant, because two
   * successive additions have now missed this by hand.
   */
  /* The figure clause or, on a piece with nobody in it, the place's; whichever is longer. */
  + 2 + Math.max(
    longestClause(STORYBOARD_SHOT_SIZES),
    longestClause(STORYBOARD_SHOT_SIZES.map((size) => ({ clause: size.emptyClause }))),
  )
  + 2 + longestClause(STORYBOARD_SUBJECT_PLACEMENTS)
  + 2 + longestClause(STORYBOARD_SUBJECT_POSTURES)
  /*
   * THE SCENE BAND'S SETTING AND ITS SEAM (#58, 2026-09-01). Added to the
   * derivation in the same commit as the field, and the brute force below loops
   * it -- the fourth addition to this ceiling, and the first written with the
   * guard rather than after it.
   */
  + 2 + STORYBOARD_SCENE_SETTING_MAX_CHARS
  + 2
  /*
   * THE LONGEST MEDIUM, not the graphite one, and this is the THIRD time this
   * derivation has been missed by hand.
   *
   * It read `STORYBOARD_SKETCH_STYLE_CLAUSE.length` -- correct when graphite
   * was the only medium there could be, and wrong from the moment the medium
   * became a slot. Measured: graphite composes 3,969 against a 3,974 ceiling
   * and fits by five characters, while `graphite-spot-colour` composes 4,480
   * and is refused by 506. A producer who picks a colour medium and fills their
   * contract gets a FALSE REFUSAL at admission on a panel the editor accepted
   * and saved.
   */
  /*
   * THE RENDERING CLAUSE, whichever of the two states it -- and this is the
   * FOURTH addition to this derivation, so it is written as a max rather than a
   * sum on purpose.
   *
   * A panel states its idiom exactly once: either the longest medium clause
   * from the table, or the clause derived from the style's own treatment, which
   * is a fixed scaffold plus one contract field at its cap. Adding them would
   * buy headroom the composer can never use and trip the "not absurdly loose"
   * half of the ceiling test; taking the max tracks the real worst case.
   *
   * Measured when this landed: the derived branch overflowed the old ceiling by
   * 158 characters at `style tags at cap/graphite/loose/close/together/
   * three-quarter`, and the brute force named it before the change shipped --
   * which is what the previous three misses did not have.
   */
  + Math.max(
    longestClause(STORYBOARD_SKETCH_MEDIA),
    STORYBOARD_DERIVED_SKETCH_SCAFFOLD_CHARS + STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS,
  )
  /*
   * AND THE PALETTE, which a colour medium now composes. `filmLook` is one more
   * contract field reaching the sketch, with its own ". " seam, whenever the
   * medium is not graphite.
   */
  + 2 + STORYBOARD_STYLE_CONTRACT_MAX_FIELD_CHARS
  /* How figures are drawn (#165): one clause after the framing, with its own seam. */
  + 2 + longestClause(STORYBOARD_SKETCH_FIGURES)
  /* Joined to the medium clause by a single space, not a ". " seam. */
  + 1 + longestClause(STORYBOARD_SKETCH_FIDELITIES);

const BINDING_IDS = ["prompt", "seed", "width", "height", "outputPrefix"] as const;
const SAFE_PANEL_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export class StoryboardPanelSketchContractError extends Error {
  readonly code: "invalid-request" | "invalid-source" | "invalid-payload";

  constructor(
    code: StoryboardPanelSketchContractError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "StoryboardPanelSketchContractError";
    this.code = code;
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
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

/**
 * DIVERGENCE 1 -- THE REQUEST ACCEPTS NOTHING.
 *
 * The item lane lets a caller send prompt, seed, width and height. This one
 * cannot, and the reason is the CAS token rather than taste: the composed
 * prompt, the seed and the raster are all INSIDE
 * `storyboardPanelSourceSha256`. A request-supplied or server-generated value
 * would produce a payload whose SHA `claimStoryboardPanelRender` can never
 * re-derive from the stored panel, so the claim would come back `diverged`
 * forever and the panel would be permanently unrenderable.
 *
 * Everything the Run needs is already on the panel. An empty body is the only
 * legal body, and anything else is refused by name so the caller learns why.
 */
export function parseStoryboardPanelSketchRequest(raw: string): Record<string, never> {
  const text = raw.trim();
  if (text.length === 0) return Object.freeze({});
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new StoryboardPanelSketchContractError(
      "invalid-request",
      "The panel sketch request body is not valid JSON.",
      { cause: error },
    );
  }
  const body = record(value);
  if (!body) {
    throw new StoryboardPanelSketchContractError(
      "invalid-request",
      "The panel sketch request body must be a JSON object.",
    );
  }
  const keys = Object.keys(body);
  if (keys.length > 0) {
    throw new StoryboardPanelSketchContractError(
      "invalid-request",
      `A panel sketch takes no settings; the prompt, seed and size all come from the panel. `
      + `Remove: ${keys.join(", ")}.`,
    );
  }
  return Object.freeze({});
}

/** The Recipe-owned output path. Never producer-controlled. */
export function storyboardPanelOutputPrefix(projectId: string, panelId: string): string {
  if (!SAFE_PANEL_TOKEN.test(projectId) || !SAFE_PANEL_TOKEN.test(panelId)) {
    throw new StoryboardPanelSketchContractError(
      "invalid-source",
      "The stored project or panel id is not safe for a ComfyUI output prefix.",
    );
  }
  return `storyboard/${projectId}/${panelId}`;
}

/**
 * DIVERGENCE 2 -- THE RASTER IS PINNED.
 *
 * The item lane validates dimensions against `% 32 === 0`. THIS LANE'S OWN
 * RASTER FAILS THAT: 880 % 32 = 16. The /32 is an item-lane convention, not a
 * model constraint -- `EmptySD3LatentImage` declares step=16 on both axes, and
 * 1184 and 880 both satisfy it.
 *
 * Copying `validDimension` here would refuse this lane's own raster inside its
 * own payload self-assert, and every admission would 409 with a message about
 * dimensions that the producer never chose. So the raster is not validated as a
 * range at all: it is pinned to the two constants, which is also what the source
 * SHA hashes.
 */
/**
 * The bound raster must be the one this payload's own snapshot declares.
 *
 * IT USED TO COMPARE AGAINST MODULE CONSTANTS, which was right while every
 * board on every project drew at one size. The panel raster is now derived from
 * the PROJECT's canvas -- a portrait project gets portrait panels -- so a fixed
 * pair here would refuse every board that is not 16:9.
 *
 * This is not a weaker check. The snapshot is inside the source SHA, so the
 * declared raster cannot be edited without invalidating the payload; what this
 * asserts is that the bindings handed to ComfyUI agree with the bytes that were
 * hashed. A payload claiming one size and rendering another is exactly what it
 * still refuses.
 *
 * The sanity bounds stay absolute, because they are properties of the LANE
 * rather than of the project: `EmptySD3LatentImage` declares step 16, and the
 * lane is not qualified past 2048 on an axis.
 */
function assertPanelRaster(
  width: unknown,
  height: unknown,
  label: string,
  expected: { readonly width: number; readonly height: number },
): asserts width is number {
  if (width !== expected.width || height !== expected.height) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      `${label} must be exactly ${expected.width}x${expected.height}, this panel's raster.`,
    );
  }
  if (
    typeof width !== "number" || typeof height !== "number"
    || width % 16 !== 0 || height % 16 !== 0
    || width < 512 || height < 512 || width > 2048 || height > 2048
  ) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      `${label} must sit on the /16 latent grid between 512 and 2048; got ${String(width)}x${String(height)}.`,
    );
  }
}

function validSeed(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= STORYBOARD_MAX_SEED;
}

function parsedSourceSnapshot(
  payload: WorkflowPackageJobPayload,
): StoryboardPanelSourceSnapshot {
  const source = record(payload.resource.sourceSnapshot);
  if (
    !source
    || !exactObjectKeys(source, [
      "projectId",
      "panelId",
      "composedPrompt",
      "sketchStyleVersion",
      "seed",
      "width",
      "height",
    ])
    || typeof source.projectId !== "string"
    || typeof source.panelId !== "string"
    || typeof source.composedPrompt !== "string"
    || typeof source.sketchStyleVersion !== "number"
    || !validSeed(source.seed)
    || source.panelId !== payload.resource.id
  ) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      "The panel sketch source snapshot is malformed or cites another panel.",
    );
  }
  /*
   * The snapshot's own raster is checked for SHAPE against itself: it is the
   * authority for this payload, so there is nothing above it to compare to.
   * The lane bounds below it are what stop a malformed one.
   */
  assertPanelRaster(source.width, source.height, "The snapshot raster", {
    width: source.width as number,
    height: source.height as number,
  });
  return Object.freeze({
    projectId: source.projectId,
    panelId: source.panelId,
    composedPrompt: source.composedPrompt,
    sketchStyleVersion: source.sketchStyleVersion,
    seed: source.seed,
    width: source.width,
    height: source.height,
  }) as StoryboardPanelSourceSnapshot;
}

function bindingMap(
  bindings: readonly WorkflowPackageBinding[],
): Map<string, unknown> {
  const ids = bindings.map((binding) => binding.slotId);
  if (ids.length !== BINDING_IDS.length || BINDING_IDS.some((slot) => !ids.includes(slot))) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      "The panel sketch Workflow Package must bind exactly prompt, seed, width, height, and outputPrefix.",
    );
  }
  return new Map(bindings.map((binding) => [binding.slotId, binding.value]));
}

/** Validate every cross-link at the immutable payload boundary. */
export function assertStoryboardPanelSketchPayload(
  value: unknown,
): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      "The panel sketch Workflow Package payload is malformed.",
      { cause: error },
    );
  }

  /* TWO ENGINES, ONE RESOURCE TYPE: the reference recipe has its own shape and its own check; the quick lane below is byte-for-byte what it was. */
  if (payload.recipe.id === STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_ID) {
    return assertStoryboardPanelReferenceSketchPayload(payload);
  }
  if (payload.recipe.id === STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_ID) {
    return assertStoryboardPanelWordsSketchPayload(payload);
  }
  if (payload.recipe.id === STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID) {
    return assertStoryboardPanelFilmSketchPayload(payload);
  }
  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256
    || payload.evidenceEpoch !== STORYBOARD_PANEL_SKETCH_EVIDENCE_EPOCH
    || payload.resource.type !== STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE
    || payload.recipe.id !== STORYBOARD_PANEL_SKETCH_RECIPE_ID
    || payload.recipe.version !== STORYBOARD_PANEL_SKETCH_RECIPE_VERSION
    || payload.package.artifactId !== STORYBOARD_PANEL_SKETCH_PACKAGE_ID
    || payload.package.expectedRevisionId !== STORYBOARD_PANEL_SKETCH_PACKAGE_REVISION
    || payload.engine !== "z-image"
    || payload.output.role !== STORYBOARD_PANEL_SKETCH_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      "The panel sketch Recipe, revision, engine, or output identity is unsupported.",
    );
  }

  const source = parsedSourceSnapshot(payload);
  if (storyboardPanelSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      "The panel sketch source snapshot does not match its SHA-256.",
    );
  }

  // The intent is EMPTY by construction; see divergence 1.
  const intent = record(payload.intent);
  if (!intent || Object.keys(intent).length !== 0) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      "A panel sketch carries no intent: every input comes from the panel itself.",
    );
  }

  const bindings = bindingMap(payload.bindings);
  const prompt = bindings.get("prompt");
  if (
    typeof prompt !== "string"
    || prompt.trim().length === 0
    || prompt.length > STORYBOARD_PANEL_MAX_BOUND_PROMPT
  ) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      `The panel sketch prompt binding must be text of at most ${STORYBOARD_PANEL_MAX_BOUND_PROMPT} characters.`,
    );
  }
  if (prompt !== source.composedPrompt) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      "The panel sketch prompt binding differs from the snapshot's composed prompt.",
    );
  }
  const seed = bindings.get("seed");
  if (seed !== source.seed) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      "The panel sketch seed binding differs from the panel's own seed.",
    );
  }
  /*
   * And the BINDINGS must equal the snapshot's raster. This is the check that
   * matters: a payload claiming one size and handing ComfyUI another.
   */
  assertPanelRaster(bindings.get("width"), bindings.get("height"), "The bound raster", {
    width: source.width,
    height: source.height,
  });
  if (
    bindings.get("outputPrefix")
    !== storyboardPanelOutputPrefix(source.projectId, source.panelId)
  ) {
    throw new StoryboardPanelSketchContractError(
      "invalid-payload",
      "The panel sketch output prefix is not the exact Recipe-owned prefix.",
    );
  }
  return payload;
}

/**
 * Build the durable payload from the stored panel, then immediately validate it.
 *
 * Everything is read from the panel: nothing is defaulted, nothing is generated,
 * and there is no intent to reconcile. That is what makes the payload's SHA
 * re-derivable from the panel at claim time.
 */
export function createStoryboardPanelSketchPayload(input: {
  readonly projectId: string;
  readonly panel: Pick<StoryboardPanelV1, "id" | "sketchPrompt" | "seed">;
  /*
   * Passed in rather than looked up, and REQUIRED rather than defaulted. The
   * admitting server holds the board already; a default of `null` here would
   * make "the caller forgot" indistinguishable from "this board has no
   * contract", and the first of those bricks every panel on the board with a
   * permanent `diverged`.
   */
  readonly styleContract: StoryboardStyleContractV1 | null;
  /** Required for the same reason the contract is: a default hides a forgotten caller. */
  readonly fidelity: StoryboardSketchFidelity;
  /** Likewise. The medium is inside the composed prompt, which is the CAS token. */
  readonly medium: StoryboardSketchMedium;
  /*
   * The project's canvas, because the panel raster derives from it. Required
   * rather than defaulted for the same reason as the two above.
   */
  readonly projectWidth: number;
  readonly projectHeight: number;
  /** The band's setting, "" when none. Required: it is inside the CAS token. */
  readonly sceneSetting: string;
  /** The piece declares no people (`castPolicy: "none"`). Required: it is inside the CAS token. */
  readonly projectNobody: boolean;
  /** How figures are drawn (#165). Required: it is inside the CAS token. */
  readonly figures: StoryboardSketchFigures;
}): WorkflowPackageJobPayload {
  const source = storyboardPanelSourceSnapshot(
    { id: input.projectId, width: input.projectWidth, height: input.projectHeight },
    input.panel,
    input.styleContract,
    input.fidelity,
    input.medium,
    input.sceneSetting,
    input.projectNobody,
    input.figures,
  );
  const bindings: WorkflowPackageBinding[] = [
    { slotId: "prompt", value: source.composedPrompt },
    { slotId: "seed", value: source.seed },
    { slotId: "width", value: source.width },
    { slotId: "height", value: source.height },
    { slotId: "outputPrefix", value: storyboardPanelOutputPrefix(source.projectId, source.panelId) },
  ];
  return assertStoryboardPanelSketchPayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: Z_IMAGE_TURBO_MODEL_MANIFEST,
    evidenceEpoch: STORYBOARD_PANEL_SKETCH_EVIDENCE_EPOCH,
    resource: {
      type: STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE,
      id: source.panelId,
      sourceSnapshot: source,
      sourceSha256: storyboardPanelSourceSha256(source),
    },
    intent: {},
    recipe: {
      id: STORYBOARD_PANEL_SKETCH_RECIPE_ID,
      version: STORYBOARD_PANEL_SKETCH_RECIPE_VERSION,
    },
    package: {
      artifactId: STORYBOARD_PANEL_SKETCH_PACKAGE_ID,
      expectedRevisionId: STORYBOARD_PANEL_SKETCH_PACKAGE_REVISION,
    },
    bindings,
    engine: "z-image",
    output: {
      role: STORYBOARD_PANEL_SKETCH_OUTPUT_ROLE,
      mediaKind: "image",
      cardinality: "one",
    },
  });
}


/* -------------------------------------------------------------------------- *
 * THE REFERENCE ENGINE (2026-09-04): the same resource, claim, adopt and
 * staleness as the quick lane, drawn by Qwen-Image-Edit on the project-keyframe
 * fork with two hash-bound Run inputs. Image 1 is the board's anchor, the
 * artist's own sheet panel; Image 2 is the official character's Source
 * Artifact when the panel names him. The snapshot carries both hashes, so a
 * new anchor, a new headshot or a switch of engine stales every drawn panel
 * exactly as a medium change does, and nothing hashed before this existed
 * moves: the quick snapshot keeps its seven keys.
 * -------------------------------------------------------------------------- */

export const STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_ID = "storyboard-panel-sketch-reference";
export const STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_VERSION = "1";
/*
 * THE ROLES ARE THE PACKAGE'S DECLARED INPUT IDS, not names of our own: the
 * receipt admits a prepared input only under a declared input role of the
 * compiled package ("requires exactly one declared input role"), and the
 * project-keyframe fork declares "source-image" on referenceImage and
 * "second-source-image" on secondReferenceImage, each at ordinal zero. The
 * first live admission on 2026-09-04 failed on made-up names for exactly
 * this reason. The sketch's meaning (anchor, character) lives in the
 * snapshot and the instruction, never in the role.
 */
export const STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ROLE = "source-image" as const;
export const STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ORDINAL = 0 as const;
export const STORYBOARD_PANEL_REFERENCE_SKETCH_CAST_ROLE = "second-source-image" as const;
export const STORYBOARD_PANEL_REFERENCE_SKETCH_CAST_ORDINAL = 0 as const;
/** An edit instruction is longer than a scene prompt: the panel, the band, the world, the staging and the light, plus the frame rules. */
export const STORYBOARD_PANEL_REFERENCE_MAX_BOUND_INSTRUCTION = 8_000;

export interface StoryboardPanelReferenceInput {
  readonly sha256: string;
  readonly byteLength: number;
  /** png, jpg, jpeg or webp: the bytes' own extension, which the Run input keeps. */
  readonly extension: string;
}

export interface StoryboardPanelReferenceSourceSnapshot {
  readonly projectId: string;
  readonly panelId: string;
  readonly engine: "reference";
  /** The composed instruction the edit model reads; the key is shared with the quick snapshot so the room reads one field. */
  readonly composedPrompt: string;
  readonly sketchStyleVersion: number;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly anchor: StoryboardPanelReferenceInput;
  /** The official character in frame, or null when the panel names nobody. */
  readonly castReference: (StoryboardPanelReferenceInput & { readonly characterId: string; readonly name: string }) | null;
}

const REFERENCE_SNAPSHOT_KEYS = ["projectId", "panelId", "engine", "composedPrompt", "sketchStyleVersion", "seed", "width", "height", "anchor", "castReference"] as const;
const REFERENCE_INPUT_KEYS = ["sha256", "byteLength", "extension"] as const;
const REFERENCE_CAST_KEYS = [...REFERENCE_INPUT_KEYS, "characterId", "name"] as const;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const INPUT_EXTENSION = /^(png|jpg|jpeg|webp)$/;

function parseReferenceInput(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  const raw = record(value);
  if (!raw || !exactObjectKeys(raw, keys)) return null;
  if (typeof raw.sha256 !== "string" || !SHA256_HEX.test(raw.sha256)) return null;
  if (!Number.isSafeInteger(raw.byteLength) || (raw.byteLength as number) <= 0) return null;
  if (typeof raw.extension !== "string" || !INPUT_EXTENSION.test(raw.extension)) return null;
  return raw;
}

export function storyboardPanelReferenceSourceSnapshot(input: {
  readonly projectId: string;
  readonly panelId: string;
  readonly composedPrompt: string;
  readonly sketchStyleVersion: number;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly anchor: StoryboardPanelReferenceInput;
  readonly castReference: StoryboardPanelReferenceSourceSnapshot["castReference"];
}): StoryboardPanelReferenceSourceSnapshot {
  return Object.freeze({
    projectId: input.projectId,
    panelId: input.panelId,
    engine: "reference" as const,
    composedPrompt: input.composedPrompt,
    sketchStyleVersion: input.sketchStyleVersion,
    seed: input.seed,
    width: input.width,
    height: input.height,
    anchor: Object.freeze({ sha256: input.anchor.sha256, byteLength: input.anchor.byteLength, extension: input.anchor.extension }),
    castReference: input.castReference
      ? Object.freeze({
        sha256: input.castReference.sha256,
        byteLength: input.castReference.byteLength,
        extension: input.castReference.extension,
        characterId: input.castReference.characterId,
        name: input.castReference.name,
      })
      : null,
  });
}

/** Field order written out, as the quick lane does: the digest must not depend on how the object was built. */
export function storyboardPanelReferenceSourceSha256(source: StoryboardPanelReferenceSourceSnapshot): string {
  return createHash("sha256").update(JSON.stringify({
    projectId: source.projectId,
    panelId: source.panelId,
    engine: source.engine,
    composedPrompt: source.composedPrompt,
    sketchStyleVersion: source.sketchStyleVersion,
    seed: source.seed,
    width: source.width,
    height: source.height,
    anchor: { sha256: source.anchor.sha256, byteLength: source.anchor.byteLength, extension: source.anchor.extension },
    castReference: source.castReference
      ? { sha256: source.castReference.sha256, byteLength: source.castReference.byteLength, extension: source.castReference.extension, characterId: source.castReference.characterId, name: source.castReference.name }
      : null,
  })).digest("hex");
}

export function storyboardPanelReferenceRunInputPlans(input: {
  readonly runId: string;
  readonly source: StoryboardPanelReferenceSourceSnapshot;
}): { readonly anchor: WorkflowPackageRunInputLocatorPlan; readonly cast: WorkflowPackageRunInputLocatorPlan | null } {
  try {
    const anchor = planWorkflowPackageRunInputLocator({
      runId: input.runId,
      role: STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ROLE,
      ordinal: STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ORDINAL,
      sha256: input.source.anchor.sha256,
      extension: input.source.anchor.extension,
    });
    const cast = input.source.castReference
      ? planWorkflowPackageRunInputLocator({
        runId: input.runId,
        role: STORYBOARD_PANEL_REFERENCE_SKETCH_CAST_ROLE,
        ordinal: STORYBOARD_PANEL_REFERENCE_SKETCH_CAST_ORDINAL,
        sha256: input.source.castReference.sha256,
        extension: input.source.castReference.extension,
      })
      : null;
    return { anchor, cast };
  } catch (error) {
    throw new StoryboardPanelSketchContractError("invalid-source", "The reference sketch cannot derive its Run input selectors from the anchor's and the character's hashes.", { cause: error });
  }
}

/** The fork with two reference slots when a character is in frame; the one-reference fork when nobody is. */
export function storyboardPanelReferencePackageFor(source: Pick<StoryboardPanelReferenceSourceSnapshot, "castReference">): { readonly artifactId: string; readonly expectedRevisionId: string } {
  return source.castReference
    ? { artifactId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID, expectedRevisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION }
    : { artifactId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID, expectedRevisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION };
}

export function createStoryboardPanelReferenceSketchPayload(input: {
  readonly runId: string;
  readonly source: StoryboardPanelReferenceSourceSnapshot;
}): WorkflowPackageJobPayload {
  const source = input.source;
  const plans = storyboardPanelReferenceRunInputPlans({ runId: input.runId, source });
  const bindings: WorkflowPackageBinding[] = [
    { slotId: "referenceImage", value: plans.anchor.selector },
    ...(plans.cast ? [{ slotId: "secondReferenceImage", value: plans.cast.selector }] : []),
    { slotId: "prompt", value: source.composedPrompt },
    { slotId: "seed", value: source.seed },
    { slotId: "width", value: source.width },
    { slotId: "height", value: source.height },
    { slotId: "outputPrefix", value: storyboardPanelOutputPrefix(source.projectId, source.panelId) },
  ];
  return assertStoryboardPanelSketchPayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
    evidenceEpoch: STORYBOARD_PANEL_SKETCH_EVIDENCE_EPOCH,
    resource: {
      type: STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE,
      id: source.panelId,
      sourceSnapshot: source,
      sourceSha256: storyboardPanelReferenceSourceSha256(source),
    },
    intent: {},
    recipe: { id: STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_ID, version: STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_VERSION },
    package: storyboardPanelReferencePackageFor(source),
    bindings,
    engine: "qwen-image-edit",
    output: { role: STORYBOARD_PANEL_SKETCH_OUTPUT_ROLE, mediaKind: "image", cardinality: "one" },
  });
}

function parsedReferenceSourceSnapshot(payload: WorkflowPackageJobPayload): StoryboardPanelReferenceSourceSnapshot {
  const source = record(payload.resource.sourceSnapshot);
  const anchor = source ? parseReferenceInput(source.anchor, REFERENCE_INPUT_KEYS) : null;
  const cast = source && source.castReference !== null ? parseReferenceInput(source.castReference, REFERENCE_CAST_KEYS) : null;
  if (
    !source
    || !exactObjectKeys(source, REFERENCE_SNAPSHOT_KEYS)
    || typeof source.projectId !== "string"
    || typeof source.panelId !== "string"
    || source.engine !== "reference"
    || typeof source.composedPrompt !== "string"
    || typeof source.sketchStyleVersion !== "number"
    || !validSeed(source.seed)
    || source.panelId !== payload.resource.id
    || !anchor
    || (source.castReference !== null && (!cast || typeof cast.characterId !== "string" || typeof cast.name !== "string"))
  ) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The reference sketch source snapshot is malformed or cites another panel.");
  }
  assertPanelRaster(source.width, source.height, "The snapshot raster", { width: source.width as number, height: source.height as number });
  return storyboardPanelReferenceSourceSnapshot({
    projectId: source.projectId,
    panelId: source.panelId,
    composedPrompt: source.composedPrompt,
    sketchStyleVersion: source.sketchStyleVersion,
    seed: source.seed,
    width: source.width as number,
    height: source.height as number,
    anchor: { sha256: anchor.sha256 as string, byteLength: anchor.byteLength as number, extension: anchor.extension as string },
    castReference: cast
      ? { sha256: cast.sha256 as string, byteLength: cast.byteLength as number, extension: cast.extension as string, characterId: cast.characterId as string, name: cast.name as string }
      : null,
  });
}

/** The reference sketch payload, or the reason it is not one; the run id is read off the anchor binding's selector so the selectors are checked against their own plan. */
function assertStoryboardPanelReferenceSketchPayload(payload: WorkflowPackageJobPayload): WorkflowPackageJobPayload {
  const source = parsedReferenceSourceSnapshot(payload);
  const pkg = storyboardPanelReferencePackageFor(source);
  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256
    || payload.evidenceEpoch !== STORYBOARD_PANEL_SKETCH_EVIDENCE_EPOCH
    || payload.resource.type !== STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE
    || payload.recipe.version !== STORYBOARD_PANEL_REFERENCE_SKETCH_RECIPE_VERSION
    || payload.package.artifactId !== pkg.artifactId
    || payload.package.expectedRevisionId !== pkg.expectedRevisionId
    || payload.engine !== "qwen-image-edit"
    || payload.output.role !== STORYBOARD_PANEL_SKETCH_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The reference sketch Recipe, package, engine, or output identity is unsupported.");
  }
  if (storyboardPanelReferenceSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The reference sketch source snapshot does not match its SHA-256.");
  }
  const intent = record(payload.intent);
  if (!intent || Object.keys(intent).length !== 0) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "A reference sketch carries no intent: every input comes from the panel, the anchor and the character.");
  }
  const expectedIds = source.castReference
    ? ["referenceImage", "secondReferenceImage", "prompt", "seed", "width", "height", "outputPrefix"]
    : ["referenceImage", "prompt", "seed", "width", "height", "outputPrefix"];
  const ids = payload.bindings.map((binding) => binding.slotId);
  if (ids.length !== expectedIds.length || expectedIds.some((slot) => !ids.includes(slot))) {
    throw new StoryboardPanelSketchContractError("invalid-payload", `The reference sketch must bind exactly ${expectedIds.join(", ")}.`);
  }
  const values = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  const selector = values.get("referenceImage");
  const runId = typeof selector === "string" ? /^[^/]+\/([0-9a-f-]{36})\//.exec(selector)?.[1] ?? null : null;
  if (!runId) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The reference sketch anchor binding is not a Run input selector.");
  }
  const plans = storyboardPanelReferenceRunInputPlans({ runId, source });
  if (selector !== plans.anchor.selector) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The reference sketch anchor binding must be the exact source-image ordinal-zero Run input selector derived from the anchor's hash.");
  }
  const second = values.get("secondReferenceImage");
  if (plans.cast ? second !== plans.cast.selector : second !== undefined) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The reference sketch character binding must be the exact second-source-image ordinal-zero Run input selector derived from the Source Artifact's hash, and absent when nobody is in frame.");
  }
  const prompt = values.get("prompt");
  if (typeof prompt !== "string" || prompt.trim().length === 0 || prompt.length > STORYBOARD_PANEL_REFERENCE_MAX_BOUND_INSTRUCTION || prompt !== source.composedPrompt) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The reference sketch instruction binding must be the snapshot's composed instruction.");
  }
  if (values.get("seed") !== source.seed) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The reference sketch seed binding differs from the panel's own seed.");
  }
  assertPanelRaster(values.get("width"), values.get("height"), "The bound raster", { width: source.width, height: source.height });
  if (values.get("outputPrefix") !== storyboardPanelOutputPrefix(source.projectId, source.panelId)) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The reference sketch output prefix is not the exact Recipe-owned prefix.");
  }
  return payload;
}

/* -------------------------------------------------------------------------- *
 * THE COMPARISON ENGINES (#165, 2026-09-14): FLUX.2 [klein] 4B distilled and
 * base, and Z-Image Base, each drawing the quick lane's exact composed words
 * on its own pinned text-to-image package. Same resource, claim, adoption and
 * staleness as the other two engines. The snapshot is the quick snapshot plus
 * `engine` and `packageRevision`, in a recipe of its own: switching a board
 * between any two engines restales its drawn panels, and neither the quick
 * snapshot's seven keys nor the reference snapshot moves.
 * -------------------------------------------------------------------------- */

export const STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_ID = "storyboard-panel-sketch-words";
export const STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_VERSION = "1";

const WORDS_ENGINE_PACKAGES: Readonly<Record<StoryboardWordsSketchEngine, {
  readonly artifactId: string;
  readonly expectedRevisionId: string;
  readonly modelManifest: WorkflowModelDependencyManifest;
}>> = Object.freeze({
  "flux2-klein": { artifactId: FLUX2_KLEIN_4B_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_4B_PACKAGE_REVISION, modelManifest: FLUX2_KLEIN_4B_MODEL_MANIFEST },
  "flux2-klein-base": { artifactId: FLUX2_KLEIN_BASE_4B_PACKAGE_ID, expectedRevisionId: FLUX2_KLEIN_BASE_4B_PACKAGE_REVISION, modelManifest: FLUX2_KLEIN_BASE_4B_MODEL_MANIFEST },
  "z-image-base": { artifactId: Z_IMAGE_BASE_PACKAGE_ID, expectedRevisionId: Z_IMAGE_BASE_PACKAGE_REVISION, modelManifest: Z_IMAGE_BASE_MODEL_MANIFEST },
});

/** The pinned package an engine draws with. */
export function storyboardPanelWordsSketchPackageFor(engine: StoryboardWordsSketchEngine): { readonly artifactId: string; readonly expectedRevisionId: string } {
  const pkg = WORDS_ENGINE_PACKAGES[engine];
  return { artifactId: pkg.artifactId, expectedRevisionId: pkg.expectedRevisionId };
}

export interface StoryboardPanelWordsSourceSnapshot {
  readonly projectId: string;
  readonly panelId: string;
  readonly engine: StoryboardWordsSketchEngine;
  /** The package revision the engine draws with: a re-pinned graph restales what the old one drew. */
  readonly packageRevision: string;
  readonly composedPrompt: string;
  readonly sketchStyleVersion: number;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
}

const WORDS_SNAPSHOT_KEYS = ["projectId", "panelId", "engine", "packageRevision", "composedPrompt", "sketchStyleVersion", "seed", "width", "height"] as const;

/** The quick snapshot's words, seed and raster, drawn by another engine. */
export function storyboardPanelWordsSourceSnapshot(
  quick: StoryboardPanelSourceSnapshot,
  engine: StoryboardWordsSketchEngine,
): StoryboardPanelWordsSourceSnapshot {
  return Object.freeze({
    projectId: quick.projectId,
    panelId: quick.panelId,
    engine,
    packageRevision: WORDS_ENGINE_PACKAGES[engine].expectedRevisionId,
    composedPrompt: quick.composedPrompt,
    sketchStyleVersion: quick.sketchStyleVersion,
    seed: quick.seed,
    width: quick.width,
    height: quick.height,
  });
}

/** Field order written out, as the other two engines do. */
export function storyboardPanelWordsSourceSha256(source: StoryboardPanelWordsSourceSnapshot): string {
  return createHash("sha256").update(JSON.stringify({
    projectId: source.projectId,
    panelId: source.panelId,
    engine: source.engine,
    packageRevision: source.packageRevision,
    composedPrompt: source.composedPrompt,
    sketchStyleVersion: source.sketchStyleVersion,
    seed: source.seed,
    width: source.width,
    height: source.height,
  })).digest("hex");
}

export function createStoryboardPanelWordsSketchPayload(input: {
  readonly source: StoryboardPanelWordsSourceSnapshot;
}): WorkflowPackageJobPayload {
  const source = input.source;
  const pkg = WORDS_ENGINE_PACKAGES[source.engine];
  return assertStoryboardPanelSketchPayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: pkg.modelManifest,
    evidenceEpoch: STORYBOARD_PANEL_SKETCH_EVIDENCE_EPOCH,
    resource: {
      type: STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE,
      id: source.panelId,
      sourceSnapshot: source,
      sourceSha256: storyboardPanelWordsSourceSha256(source),
    },
    intent: {},
    recipe: { id: STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_ID, version: STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_VERSION },
    package: { artifactId: pkg.artifactId, expectedRevisionId: pkg.expectedRevisionId },
    bindings: [
      { slotId: "prompt", value: source.composedPrompt },
      { slotId: "seed", value: source.seed },
      { slotId: "width", value: source.width },
      { slotId: "height", value: source.height },
      { slotId: "outputPrefix", value: storyboardPanelOutputPrefix(source.projectId, source.panelId) },
    ],
    /*
     * The residency guardian's family for a small text-to-image model: the
     * Z-Image floor on the Spark. An honest engine id of its own comes only if
     * the comparison keeps one of these.
     */
    engine: "z-image",
    output: { role: STORYBOARD_PANEL_SKETCH_OUTPUT_ROLE, mediaKind: "image", cardinality: "one" },
  });
}

function parsedWordsSourceSnapshot(payload: WorkflowPackageJobPayload): StoryboardPanelWordsSourceSnapshot {
  const source = record(payload.resource.sourceSnapshot);
  if (
    !source
    || !exactObjectKeys(source, WORDS_SNAPSHOT_KEYS)
    || typeof source.projectId !== "string"
    || typeof source.panelId !== "string"
    || !isStoryboardWordsSketchEngine(source.engine)
    || source.packageRevision !== WORDS_ENGINE_PACKAGES[source.engine].expectedRevisionId
    || typeof source.composedPrompt !== "string"
    || typeof source.sketchStyleVersion !== "number"
    || !validSeed(source.seed)
    || source.panelId !== payload.resource.id
  ) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The comparison sketch source snapshot is malformed, names another package, or cites another panel.");
  }
  assertPanelRaster(source.width, source.height, "The snapshot raster", { width: source.width as number, height: source.height as number });
  return Object.freeze({
    projectId: source.projectId,
    panelId: source.panelId,
    engine: source.engine,
    packageRevision: source.packageRevision,
    composedPrompt: source.composedPrompt,
    sketchStyleVersion: source.sketchStyleVersion,
    seed: source.seed as number,
    width: source.width as number,
    height: source.height as number,
  });
}

function assertStoryboardPanelWordsSketchPayload(payload: WorkflowPackageJobPayload): WorkflowPackageJobPayload {
  const source = parsedWordsSourceSnapshot(payload);
  const pkg = WORDS_ENGINE_PACKAGES[source.engine];
  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== pkg.modelManifest.manifestSha256
    || payload.evidenceEpoch !== STORYBOARD_PANEL_SKETCH_EVIDENCE_EPOCH
    || payload.resource.type !== STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE
    || payload.recipe.version !== STORYBOARD_PANEL_WORDS_SKETCH_RECIPE_VERSION
    || payload.package.artifactId !== pkg.artifactId
    || payload.package.expectedRevisionId !== pkg.expectedRevisionId
    || payload.engine !== "z-image"
    || payload.output.role !== STORYBOARD_PANEL_SKETCH_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The comparison sketch Recipe, package, engine, or output identity is unsupported.");
  }
  if (storyboardPanelWordsSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The comparison sketch source snapshot does not match its SHA-256.");
  }
  const intent = record(payload.intent);
  if (!intent || Object.keys(intent).length !== 0) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "A comparison sketch carries no intent: every input comes from the panel itself.");
  }
  const bindings = bindingMap(payload.bindings);
  const prompt = bindings.get("prompt");
  if (typeof prompt !== "string" || prompt.trim().length === 0 || prompt.length > STORYBOARD_PANEL_MAX_BOUND_PROMPT || prompt !== source.composedPrompt) {
    throw new StoryboardPanelSketchContractError("invalid-payload", `The comparison sketch prompt binding must be the snapshot's composed prompt, at most ${STORYBOARD_PANEL_MAX_BOUND_PROMPT} characters.`);
  }
  if (bindings.get("seed") !== source.seed) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The comparison sketch seed binding differs from the panel's own seed.");
  }
  assertPanelRaster(bindings.get("width"), bindings.get("height"), "The bound raster", { width: source.width, height: source.height });
  if (bindings.get("outputPrefix") !== storyboardPanelOutputPrefix(source.projectId, source.panelId)) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The comparison sketch output prefix is not the exact Recipe-owned prefix.");
  }
  return payload;
}

/* -------------------------------------------------------------------------- *
 * A FILM PANEL'S SKETCH (`film-sketch@N`, issue #255, 2026-11-22). A Film board
 * draws each panel as the plan: where the place has a picture the project keeps
 * (the very Image 1 its still is drafted from), a one-reference klein edit of
 * that picture, the words being the place line, the plan in a sentence and the
 * board's drawing medium (`film-board-sketch`); where it has none, the panel's
 * own words on the board's engine, today's path, with the drawing medium in the
 * slot a Film style's film treatment used to fill.
 *
 * ITS OWN RECIPE, like the reference and comparison engines: the snapshot
 * records the composer version, the form, the package and the facts resolved
 * from the plan and the picture, so a sketch drawn under it reads as it was
 * recorded, and the quick, comparison and reference snapshots do not move by a
 * byte. The store cannot read the plan or the picture, so the facts ride in
 * the snapshot and the claim, exactly as the reference engine's character does;
 * the store verifies everything else it holds (the panel's plan, size, seed and
 * the board's medium). The board's APPROVAL still hashes the quick snapshot
 * (`board-approval.ts`), so this changes no approved board.
 *
 * A NEW COMPOSER VERSION KEEPS THIS RECIPE (`film-sketch@2`). The snapshot's
 * shape is unchanged and already names its composer, in the snapshot and in
 * its facts, and the words are composed under the facts' own version, so an
 * @1 payload, claim, adoption and receipt read and recompose byte for byte.
 * -------------------------------------------------------------------------- */

export const STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID = "storyboard-panel-sketch-film";
export const STORYBOARD_PANEL_FILM_SKETCH_RECIPE_VERSION = "1";
/** The package a Film sketch over the place's picture draws with: Image 1 is the place. */
export const STORYBOARD_PANEL_FILM_PLACE_PACKAGE_ID = FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID;

/** "place": an edit of the place's picture. "words": the panel's words, in the board's drawing medium. */
export type StoryboardPanelFilmSketchForm = "place" | "words";

export interface StoryboardPanelFilmSourceSnapshot {
  readonly projectId: string;
  readonly panelId: string;
  readonly engine: "film";
  readonly composer: FilmSketchComposerVersion;
  readonly form: StoryboardPanelFilmSketchForm;
  /** The package revision the sketch draws with: a re-pinned graph restales what the old one drew. */
  readonly packageRevision: string;
  readonly composedPrompt: string;
  readonly sketchStyleVersion: number;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  /** What the server resolved beyond the panel: the place's picture and the people the plan puts in frame. */
  readonly facts: FilmPanelSketchFactsV1;
}

const FILM_SNAPSHOT_KEYS = ["projectId", "panelId", "engine", "composer", "form", "packageRevision", "composedPrompt", "sketchStyleVersion", "seed", "width", "height", "facts"] as const;

type FilmSketchPackage = { readonly artifactId: string; readonly expectedRevisionId: string; readonly modelManifest: WorkflowModelDependencyManifest };
const FILM_PLACE_PACKAGE: FilmSketchPackage = Object.freeze({
  artifactId: FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID,
  expectedRevisionId: FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_REVISION,
  modelManifest: FLUX2_KLEIN_BASE_4B_EDIT_MODEL_MANIFEST,
});
/** The engines a Film panel's words draw on: the board's own, as today. The reference engine has its own path. */
type FilmWordsEngine = "quick" | StoryboardWordsSketchEngine;
const FILM_WORDS_PACKAGES: Readonly<Record<FilmWordsEngine, FilmSketchPackage>> = Object.freeze({
  quick: { artifactId: STORYBOARD_PANEL_SKETCH_PACKAGE_ID, expectedRevisionId: STORYBOARD_PANEL_SKETCH_PACKAGE_REVISION, modelManifest: Z_IMAGE_TURBO_MODEL_MANIFEST },
  ...WORDS_ENGINE_PACKAGES,
});

/** The package a Film snapshot names, or null when its form and revision do not agree. */
function filmSketchPackage(source: Pick<StoryboardPanelFilmSourceSnapshot, "form" | "packageRevision">): (FilmSketchPackage & { readonly engine: FilmWordsEngine | null }) | null {
  if (source.form === "place") return source.packageRevision === FILM_PLACE_PACKAGE.expectedRevisionId ? { ...FILM_PLACE_PACKAGE, engine: null } : null;
  const entry = (Object.entries(FILM_WORDS_PACKAGES) as [FilmWordsEngine, FilmSketchPackage][]).find(([, pkg]) => pkg.expectedRevisionId === source.packageRevision);
  return source.form === "words" && entry ? { ...entry[1], engine: entry[0] } : null;
}

/** The pinned package a Film snapshot draws with. */
export function storyboardPanelFilmSketchPackageFor(source: Pick<StoryboardPanelFilmSourceSnapshot, "form" | "packageRevision">): { readonly artifactId: string; readonly expectedRevisionId: string } {
  const pkg = filmSketchPackage(source);
  if (!pkg) throw new StoryboardPanelSketchContractError("invalid-source", "The Film sketch names no package its form draws with.");
  return { artifactId: pkg.artifactId, expectedRevisionId: pkg.expectedRevisionId };
}

/**
 * Why this machine cannot draw this Film sketch, or null when it can: the place form on the klein edit graph's hosts
 * (the DGX Spark), the words form on its board engine's. Asked again before the worker prepares the GPU.
 */
export function storyboardPanelFilmSketchHostRefusal(source: Pick<StoryboardPanelFilmSourceSnapshot, "form" | "packageRevision">, hardwareProfileId: string | null | undefined): string | null {
  const pkg = filmSketchPackage(source);
  if (!pkg) return "The Film sketch names no package its form draws with.";
  return pkg.engine === null
    ? workflowPackagesHostRefusal("A Film sketch over its place's picture (FLUX.2 klein base edit)", [pkg.artifactId], hardwareProfileId)
    : storyboardSketchEngineHardwareRefusal(pkg.engine, hardwareProfileId);
}

/** The size a Film panel's sketch is composed with: the panel's own shot size, else the plan's frame size, else none. */
function filmPanelSketchSize(panel: StoryboardPanelV1): FilmSketchSize | null {
  const shotSize = panel.shotSize;
  if (shotSize === "wide" || shotSize === "medium" || shotSize === "close" || shotSize === "detail") return shotSize;
  return panel.plan?.frame?.kind === "size" ? panel.plan.frame.size : null;
}

interface FilmSourceInputs {
  readonly project: { readonly id: string; readonly width: number; readonly height: number };
  readonly projectNobody: boolean;
  readonly board: StoryboardBoardV1 | null;
  readonly panel: StoryboardPanelV1;
  readonly film: FilmPanelSketchFactsV1;
}

/**
 * The Film snapshot a panel would be drawn under now, from the panel, its board and the resolved facts; null when the
 * words form would draw on the reference engine, which keeps its own path. The words are composed under the facts' own
 * composer version, so recorded facts recompose the words they were drawn with. Pure: the store calls it inside its lock.
 */
export function storyboardPanelFilmSourceSnapshotNow(inputs: FilmSourceInputs): StoryboardPanelFilmSourceSnapshot | null {
  const { project, board, panel } = inputs;
  const facts = filmPanelSketchFactsRecord(inputs.film);
  const base = { projectId: project.id, panelId: panel.id, engine: "film" as const, composer: facts.composer, sketchStyleVersion: STORYBOARD_SKETCH_STYLE_VERSION, seed: panel.seed, facts };
  if (facts.place) {
    const composition = composeFilmSketchComposition({ version: facts.composer, people: facts.people, head: panel.plan?.head ?? null, placement: panel.subjectPlacement, size: filmPanelSketchSize(panel) });
    const composedPrompt = composeFilmPlaceSketchInstruction({ composition, medium: storyboardBoardSketchMedium(board), fidelity: storyboardBoardSketchFidelity(board), figures: storyboardBoardSketchFigures(board) });
    return Object.freeze({ ...base, form: "place" as const, packageRevision: FILM_PLACE_PACKAGE.expectedRevisionId, composedPrompt, ...filmPlaceSketchRaster(project) });
  }
  const engine = storyboardBoardSketchEngine(board);
  if (engine === "reference") return null;
  const composedPrompt = composeStoryboardSketchPrompt(
    panel.sketchPrompt, storyboardBoardStyleContract(board), storyboardBoardSketchFidelity(board), panel,
    storyboardBoardSketchMedium(board), storyboardSceneSetting(board, panel.sceneNumber), inputs.projectNobody, storyboardBoardSketchFigures(board),
    /* the drawing medium, never a Film style's film treatment (issue #255) */ false,
  );
  return Object.freeze({ ...base, form: "words" as const, packageRevision: FILM_WORDS_PACKAGES[engine].expectedRevisionId, composedPrompt, ...storyboardPanelRaster(project) });
}

/**
 * THE PANEL'S DRAWN SKETCH, READ BACK FROM ITS OWN SHA (issue #255). A panel's art keeps the sha of the snapshot it was
 * drawn under, and that sha digests the recorded composer, the recorded facts and the words composed from the panel's
 * size and facing. So the composer version that, with these facts and this panel, reproduces the art's sha exactly is
 * the one it was recorded under, and the size and facing it was composed with are the panel's own (as far as they
 * reach the words). The drawn sketch's planned-size line is read from that, never from the current composer: an @1
 * sketch is described by @1's rules while the panel would be drawn under @2.
 *
 * Null when the panel has no art, or nothing reproduces its sha: a sketch from another engine, or one drawn before the
 * plan, the picture or the board's medium changed. The panel reads stale then, and is not described by a plan it was not
 * drawn from. Pure.
 */
export function storyboardPanelFilmDrawnSketch(inputs: FilmSourceInputs): FilmPanelDrawnSketch | null {
  const art = inputs.panel.art;
  if (!art) return null;
  for (const composer of FILM_SKETCH_COMPOSER_VERSIONS) {
    const source = storyboardPanelFilmSourceSnapshotNow({ ...inputs, film: { ...inputs.film, composer } });
    if (!source || storyboardPanelFilmSourceSha256(source) !== art.sourceSha256) continue;
    return Object.freeze({
      composer,
      form: source.form,
      sizeLine: filmSketchPlannedSizeLine({ composer, form: source.form, people: source.facts.people, size: filmPanelSketchSize(inputs.panel), head: inputs.panel.plan?.head ?? null }),
    });
  }
  return null;
}

/** Field order written out, as the other engines do: the digest must not depend on how the object was built. */
export function storyboardPanelFilmSourceSha256(source: StoryboardPanelFilmSourceSnapshot): string {
  const facts = filmPanelSketchFactsRecord(source.facts);
  return createHash("sha256").update(JSON.stringify({
    projectId: source.projectId,
    panelId: source.panelId,
    engine: source.engine,
    composer: source.composer,
    form: source.form,
    packageRevision: source.packageRevision,
    composedPrompt: source.composedPrompt,
    sketchStyleVersion: source.sketchStyleVersion,
    seed: source.seed,
    width: source.width,
    height: source.height,
    facts: {
      composer: facts.composer,
      place: facts.place ? { locationId: facts.place.locationId, sha256: facts.place.sha256, byteLength: facts.place.byteLength, extension: facts.place.extension } : null,
      people: facts.people.map((person) => ({ form: person.form, pronoun: person.pronoun, stand: person.stand, toward: person.toward })),
    },
  })).digest("hex");
}

/** The place picture's Run input plan: Image 1, the source-image role at ordinal zero, named by its hash. */
export function storyboardPanelFilmRunInputPlan(input: { readonly runId: string; readonly source: StoryboardPanelFilmSourceSnapshot }): WorkflowPackageRunInputLocatorPlan | null {
  const place = input.source.facts.place;
  if (input.source.form !== "place" || !place) return null;
  try {
    return planWorkflowPackageRunInputLocator({
      runId: input.runId,
      role: STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ROLE,
      ordinal: STORYBOARD_PANEL_REFERENCE_SKETCH_ANCHOR_ORDINAL,
      sha256: place.sha256,
      extension: place.extension,
    });
  } catch (error) {
    throw new StoryboardPanelSketchContractError("invalid-source", "The Film sketch cannot derive its Run input selector from the place picture's hash.", { cause: error });
  }
}

export function createStoryboardPanelFilmSketchPayload(input: {
  readonly runId: string;
  readonly source: StoryboardPanelFilmSourceSnapshot;
}): WorkflowPackageJobPayload {
  const source = input.source;
  const pkg = filmSketchPackage(source);
  if (!pkg) throw new StoryboardPanelSketchContractError("invalid-source", "The Film sketch names no package its form draws with.");
  const plan = storyboardPanelFilmRunInputPlan(input);
  return assertStoryboardPanelSketchPayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: pkg.modelManifest,
    evidenceEpoch: STORYBOARD_PANEL_SKETCH_EVIDENCE_EPOCH,
    resource: {
      type: STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE,
      id: source.panelId,
      sourceSnapshot: source,
      sourceSha256: storyboardPanelFilmSourceSha256(source),
    },
    intent: {},
    recipe: { id: STORYBOARD_PANEL_FILM_SKETCH_RECIPE_ID, version: STORYBOARD_PANEL_FILM_SKETCH_RECIPE_VERSION },
    package: { artifactId: pkg.artifactId, expectedRevisionId: pkg.expectedRevisionId },
    bindings: [
      ...(plan ? [{ slotId: "referenceImage", value: plan.selector }] : []),
      { slotId: "prompt", value: source.composedPrompt },
      { slotId: "seed", value: source.seed },
      { slotId: "width", value: source.width },
      { slotId: "height", value: source.height },
      { slotId: "outputPrefix", value: storyboardPanelOutputPrefix(source.projectId, source.panelId) },
    ],
    /* The residency guardian's family for klein, as the still lane's klein graphs and the comparison sketches use. */
    engine: "z-image",
    output: { role: STORYBOARD_PANEL_SKETCH_OUTPUT_ROLE, mediaKind: "image", cardinality: "one" },
  });
}

function parsedFilmSourceSnapshot(payload: WorkflowPackageJobPayload): StoryboardPanelFilmSourceSnapshot {
  const source = record(payload.resource.sourceSnapshot);
  const facts = source ? parseFilmPanelSketchFacts(source.facts) : null;
  if (
    !source
    || !exactObjectKeys(source, FILM_SNAPSHOT_KEYS)
    || typeof source.projectId !== "string"
    || typeof source.panelId !== "string"
    || source.engine !== "film"
    || !FILM_SKETCH_COMPOSER_VERSIONS.includes(source.composer as FilmSketchComposerVersion)
    || (source.form !== "place" && source.form !== "words")
    || typeof source.packageRevision !== "string"
    || typeof source.composedPrompt !== "string"
    || typeof source.sketchStyleVersion !== "number"
    || !validSeed(source.seed)
    || source.panelId !== payload.resource.id
    || !facts
    || facts.composer !== source.composer
    /* the form IS whether the facts carry a place picture: a place form with no picture, or words over one, is refused */
    || (source.form === "place") !== (facts.place !== null)
    || !filmSketchPackage({ form: source.form, packageRevision: source.packageRevision })
  ) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The Film sketch source snapshot is malformed, names another package, or cites another panel.");
  }
  assertPanelRaster(source.width, source.height, "The snapshot raster", { width: source.width as number, height: source.height as number });
  return Object.freeze({
    projectId: source.projectId,
    panelId: source.panelId,
    engine: "film" as const,
    composer: source.composer as FilmSketchComposerVersion,
    form: source.form,
    packageRevision: source.packageRevision,
    composedPrompt: source.composedPrompt,
    sketchStyleVersion: source.sketchStyleVersion,
    seed: source.seed as number,
    width: source.width as number,
    height: source.height as number,
    facts,
  });
}

function assertStoryboardPanelFilmSketchPayload(payload: WorkflowPackageJobPayload): WorkflowPackageJobPayload {
  const source = parsedFilmSourceSnapshot(payload);
  const pkg = filmSketchPackage(source)!;
  if (
    payload.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    || payload.modelManifest.manifestSha256 !== pkg.modelManifest.manifestSha256
    || payload.evidenceEpoch !== STORYBOARD_PANEL_SKETCH_EVIDENCE_EPOCH
    || payload.resource.type !== STORYBOARD_PANEL_SKETCH_RESOURCE_TYPE
    || payload.recipe.version !== STORYBOARD_PANEL_FILM_SKETCH_RECIPE_VERSION
    || payload.package.artifactId !== pkg.artifactId
    || payload.package.expectedRevisionId !== pkg.expectedRevisionId
    || payload.engine !== "z-image"
    || payload.output.role !== STORYBOARD_PANEL_SKETCH_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The Film sketch Recipe, package, engine, or output identity is unsupported.");
  }
  if (storyboardPanelFilmSourceSha256(source) !== payload.resource.sourceSha256) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The Film sketch source snapshot does not match its SHA-256.");
  }
  const intent = record(payload.intent);
  if (!intent || Object.keys(intent).length !== 0) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "A Film sketch carries no intent: every input comes from the panel, its plan and its place's picture.");
  }
  const expectedIds = source.form === "place" ? ["referenceImage", ...BINDING_IDS] : [...BINDING_IDS];
  const ids = payload.bindings.map((binding) => binding.slotId);
  if (ids.length !== expectedIds.length || expectedIds.some((slot) => !ids.includes(slot))) {
    throw new StoryboardPanelSketchContractError("invalid-payload", `The Film sketch must bind exactly ${expectedIds.join(", ")}.`);
  }
  const values = new Map(payload.bindings.map((binding) => [binding.slotId, binding.value]));
  if (source.form === "place") {
    const selector = values.get("referenceImage");
    const runId = typeof selector === "string" ? /^[^/]+\/([0-9a-f-]{36})\//.exec(selector)?.[1] ?? null : null;
    const plan = runId ? storyboardPanelFilmRunInputPlan({ runId, source }) : null;
    if (!plan || selector !== plan.selector) {
      throw new StoryboardPanelSketchContractError("invalid-payload", "The Film sketch's Image 1 binding must be the exact source-image ordinal-zero Run input selector derived from the place picture's hash.");
    }
  }
  const prompt = values.get("prompt");
  if (typeof prompt !== "string" || prompt.trim().length === 0 || prompt.length > STORYBOARD_PANEL_MAX_BOUND_PROMPT || prompt !== source.composedPrompt) {
    throw new StoryboardPanelSketchContractError("invalid-payload", `The Film sketch prompt binding must be the snapshot's composed words, at most ${STORYBOARD_PANEL_MAX_BOUND_PROMPT} characters.`);
  }
  if (values.get("seed") !== source.seed) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The Film sketch seed binding differs from the panel's own seed.");
  }
  assertPanelRaster(values.get("width"), values.get("height"), "The bound raster", { width: source.width, height: source.height });
  if (values.get("outputPrefix") !== storyboardPanelOutputPrefix(source.projectId, source.panelId)) {
    throw new StoryboardPanelSketchContractError("invalid-payload", "The Film sketch output prefix is not the exact Recipe-owned prefix.");
  }
  return payload;
}

/* -------------------------------------------------------------------------- *
 * THE ONE SKETCH FINGERPRINT (#165). The sha a panel would be drawn under now,
 * by the board's engine: the staleness read compares it with the picture's,
 * and the store's claim and adoption compare it with the Run's. It was written
 * twice, once for each side, and two copies that drift make every claim
 * diverge forever; both sides now call this. The official character in frame
 * is resolved by the caller (the store cannot read characters) and is read
 * only on the reference engine. Null when nothing could be current: the
 * reference engine without an anchor.
 * -------------------------------------------------------------------------- */

const inputExtension = (filename: string): string => (/\.([a-z0-9]+)$/i.exec(filename)?.[1] ?? "png").toLowerCase();

/** The extension a Run input keeps: the stored file name's own, lowercased; png when it has none. */
export function storyboardSketchInputExtension(filename: string): string {
  return inputExtension(filename);
}

export interface StoryboardPanelSketchSourceInputs {
  readonly project: { readonly id: string; readonly width: number; readonly height: number };
  /** The piece declares no people (`castPolicy: "none"`). */
  readonly projectNobody: boolean;
  readonly board: StoryboardBoardV1 | null;
  readonly panel: StoryboardPanelV1;
  readonly referenceCast: StoryboardPanelReferenceSourceSnapshot["castReference"];
  /**
   * A Film panel's resolved facts (`film-board-sketch-server`), when its sketch is the Film recipe's; absent or null
   * for every other panel, which is drawn by the board's engine exactly as before. The caller resolves them (the store
   * cannot read the plan or the picture), as it resolves the reference engine's character.
   */
  readonly film?: FilmPanelSketchFactsV1 | null;
}

/** The reference snapshot the panel would be drawn under now, or null without an anchor. */
export function storyboardPanelReferenceSourceSnapshotNow(
  inputs: Omit<StoryboardPanelSketchSourceInputs, "projectNobody">,
): StoryboardPanelReferenceSourceSnapshot | null {
  const { project, board, panel, referenceCast } = inputs;
  const anchor = storyboardBoardSketchAnchor(board);
  if (!anchor) return null;
  return storyboardPanelReferenceSourceSnapshot({
    projectId: project.id,
    panelId: panel.id,
    composedPrompt: composeStoryboardReferenceSketchInstruction({
      panelWords: panel.sketchPrompt,
      styleContract: storyboardBoardStyleContract(board),
      sceneSetting: storyboardSceneSetting(board, panel.sceneNumber),
      castName: referenceCast?.name ?? null,
    }),
    sketchStyleVersion: STORYBOARD_SKETCH_STYLE_VERSION,
    seed: panel.seed,
    width: project.width,
    height: project.height,
    anchor: { sha256: anchor.sha256, byteLength: anchor.byteLength, extension: inputExtension(anchor.ref.filename) },
    castReference: referenceCast,
  });
}

/** The quick snapshot: the words, seed and raster every engine but the reference engine draws. */
export function storyboardPanelQuickSourceSnapshotNow(
  inputs: Pick<StoryboardPanelSketchSourceInputs, "project" | "projectNobody" | "board" | "panel">,
): StoryboardPanelSourceSnapshot {
  const { project, board, panel } = inputs;
  return storyboardPanelSourceSnapshot(
    project,
    panel,
    storyboardBoardStyleContract(board),
    storyboardBoardSketchFidelity(board),
    storyboardBoardSketchMedium(board),
    storyboardSceneSetting(board, panel.sceneNumber),
    inputs.projectNobody,
    storyboardBoardSketchFigures(board),
  );
}

export function storyboardPanelSketchSourceSha256Now(inputs: StoryboardPanelSketchSourceInputs): string | null {
  if (inputs.film) {
    const film = storyboardPanelFilmSourceSnapshotNow({ project: inputs.project, projectNobody: inputs.projectNobody, board: inputs.board, panel: inputs.panel, film: inputs.film });
    return film ? storyboardPanelFilmSourceSha256(film) : null;
  }
  const engine = storyboardBoardSketchEngine(inputs.board);
  if (engine === "reference") {
    const source = storyboardPanelReferenceSourceSnapshotNow(inputs);
    return source ? storyboardPanelReferenceSourceSha256(source) : null;
  }
  const quick = storyboardPanelQuickSourceSnapshotNow(inputs);
  if (isStoryboardWordsSketchEngine(engine)) {
    return storyboardPanelWordsSourceSha256(storyboardPanelWordsSourceSnapshot(quick, engine));
  }
  return storyboardPanelSourceSha256(quick);
}
