import "server-only";

import {
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION,
} from "@/lib/comfy/qwen-image-edit-2511-project-keyframe";
import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  planWorkflowPackageRunInputLocator,
  type WorkflowPackageRunInputLocatorPlan,
} from "@/lib/comfy/workflow-package-run-input-plan";
import {
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  parsePromptAuthorshipEvidence,
  type PromptAuthorshipReceiptEvidence,
} from "@/lib/projects/prompt-authorship-evidence-server";
import {
  PROJECT_KEYFRAME_DIMENSION_MULTIPLE,
  PROJECT_KEYFRAME_MAX_DIMENSION,
  PROJECT_KEYFRAME_MAX_PIXELS,
  PROJECT_KEYFRAME_MAX_SEED,
  PROJECT_KEYFRAME_MIN_DIMENSION,
  PROJECT_KEYFRAME_OUTPUT_ROLE,
  PROJECT_KEYFRAME_RESOURCE_TYPE,
} from "@/lib/projects/project-keyframe-workflow-package-contract";
import {
  parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  projectKeyframeConditionedWorkflowPackageSourceSha256,
  type ProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  conditionedSecondCharacterAuthority,
  type ProjectKeyframeConditionedImageAuthority,
} from "@/lib/projects/project-keyframe-conditioned-workflow-package-snapshot";
import { validatePromptText } from "@/lib/projects/prompt-text";

export const PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH =
  "generation-receipt-v1:qwen-project-keyframe:2026-07-14" as const;
export const PROJECT_KEYFRAME_CONDITIONED_RECIPE_ID =
  "project-keyframe-character-qwen" as const;
export const PROJECT_KEYFRAME_CONDITIONED_RECIPE_VERSION = "1" as const;
export const PROJECT_KEYFRAME_CONDITIONED_BODY_RECIPE_VERSION = "2" as const;
export const PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION =
  `${PROJECT_KEYFRAME_CONDITIONED_RECIPE_ID}@${PROJECT_KEYFRAME_CONDITIONED_RECIPE_VERSION}` as const;
export type ProjectKeyframeConditionedRecipeRevision =
  `${typeof PROJECT_KEYFRAME_CONDITIONED_RECIPE_ID}@${typeof PROJECT_KEYFRAME_CONDITIONED_RECIPE_VERSION | typeof PROJECT_KEYFRAME_CONDITIONED_BODY_RECIPE_VERSION}`;
export function isProjectKeyframeConditionedRecipeRevision(value: unknown): value is ProjectKeyframeConditionedRecipeRevision {
  return value === PROJECT_KEYFRAME_CONDITIONED_RECIPE_REVISION
    || value === `${PROJECT_KEYFRAME_CONDITIONED_RECIPE_ID}@${PROJECT_KEYFRAME_CONDITIONED_BODY_RECIPE_VERSION}`;
}
export function isProjectKeyframeConditionedRecipe(value: unknown): value is { id: typeof PROJECT_KEYFRAME_CONDITIONED_RECIPE_ID; version: "1" | "2" } {
  const recipe = record(value);
  return !!recipe && recipe.id === PROJECT_KEYFRAME_CONDITIONED_RECIPE_ID
    && (recipe.version === PROJECT_KEYFRAME_CONDITIONED_RECIPE_VERSION || recipe.version === PROJECT_KEYFRAME_CONDITIONED_BODY_RECIPE_VERSION);
}
export function projectKeyframeConditionedRecipeFor(source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot) {
  return { id: PROJECT_KEYFRAME_CONDITIONED_RECIPE_ID,
    version: source.version === 3 ? PROJECT_KEYFRAME_CONDITIONED_BODY_RECIPE_VERSION : PROJECT_KEYFRAME_CONDITIONED_RECIPE_VERSION };
}
export const PROJECT_KEYFRAME_CONDITIONED_BINDING_IDS = Object.freeze([
  "referenceImage",
  "prompt",
  "seed",
  "width",
  "height",
  "outputPrefix",
] as const);
/**
 * The one binding the two-character Recipe adds (#69).
 *
 * Kept OUT of the list above rather than added to it, because that list is what
 * a one-character payload must bind EXACTLY. Folding the second image in would
 * make it optional for both Recipes, and an optional identity input is one that
 * can go missing without anything noticing.
 */
export const PROJECT_KEYFRAME_CONDITIONED_SECOND_BINDING_ID =
  "secondReferenceImage" as const;
export const PROJECT_KEYFRAME_CONDITIONED_RUN_INPUT_ROLE = "source-image" as const;
export const PROJECT_KEYFRAME_CONDITIONED_RUN_INPUT_ORDINAL = 0 as const;
/**
 * The SECOND character's Run input (#69).
 *
 * A DISTINCT ROLE at ordinal 0, not the first role at ordinal 1. This said the
 * opposite and was wrong: the receipt's multi-input validator matches each
 * prepared artifact to a declared one by `artifact.id === role`, so the role has
 * to BE the declared artifact id. Sharing `source-image` across two ordinals
 * left the second input matching no declaration, and admission failed at the
 * receipt with every byte already staged.
 *
 * The character Look lane established this shape first -- `source-image` and
 * `wardrobe-image`, each ordinal 0 -- and it is the same reason: the ordinal
 * separates copies of one role, the role names which declared input this is.
 */
export const PROJECT_KEYFRAME_CONDITIONED_SECOND_RUN_INPUT_ROLE =
  "second-source-image" as const;
export const PROJECT_KEYFRAME_CONDITIONED_SECOND_RUN_INPUT_ORDINAL = 0 as const;

const SAFE_PATH_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface ProjectKeyframeConditionedWorkflowPackageScope {
  readonly projectId: string;
  readonly shotId: string;
  readonly runId: string;
}

export class ProjectKeyframeConditionedWorkflowPackageContractError extends Error {
  readonly code: "invalid-scope" | "invalid-bindings" | "invalid-payload";

  constructor(
    code: ProjectKeyframeConditionedWorkflowPackageContractError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ProjectKeyframeConditionedWorkflowPackageContractError";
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

function assertScope(
  scope: ProjectKeyframeConditionedWorkflowPackageScope,
): ProjectKeyframeConditionedWorkflowPackageScope {
  if (
    !scope
    || !SAFE_PATH_TOKEN.test(scope.projectId)
    || !SAFE_PATH_TOKEN.test(scope.shotId)
    || !UUID_V4.test(scope.runId)
  ) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-scope",
      "Conditioned project keyframe scope requires safe project and Shot ids plus a server-reserved UUID v4 Run id.",
    );
  }
  return scope;
}

export function projectKeyframeConditionedOutputPrefix(
  scope: ProjectKeyframeConditionedWorkflowPackageScope,
): string {
  const checked = assertScope(scope);
  return `keyframe/projects/${checked.projectId}/shots/${checked.shotId}/runs/${checked.runId}`;
}

function bindingMap(bindings: readonly WorkflowPackageBinding[]): Map<string, unknown> {
  if (!Array.isArray(bindings)) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-bindings",
      "Conditioned project keyframe bindings must be an array.",
    );
  }
  const values = new Map<string, unknown>();
  for (const binding of bindings) {
    if (
      !binding
      || typeof binding !== "object"
      || Array.isArray(binding)
      || Object.keys(binding).length !== 2
      || typeof binding.slotId !== "string"
      || !Object.hasOwn(binding, "value")
      || values.has(binding.slotId)
    ) {
      throw new ProjectKeyframeConditionedWorkflowPackageContractError(
        "invalid-bindings",
        "Conditioned project keyframe bindings are malformed or duplicated.",
      );
    }
    values.set(binding.slotId, binding.value);
  }
  /*
   * Exactly the six shared bindings, plus AT MOST the second image. The count is
   * checked as well as the membership, so an unknown slot cannot ride along
   * beside the known ones -- which is how a binding the receipt does not
   * describe would reach the graph.
   */
  const allowsSecond = values.has(PROJECT_KEYFRAME_CONDITIONED_SECOND_BINDING_ID);
  if (
    values.size !== PROJECT_KEYFRAME_CONDITIONED_BINDING_IDS.length + (allowsSecond ? 1 : 0)
    || PROJECT_KEYFRAME_CONDITIONED_BINDING_IDS.some((id) => !values.has(id))
  ) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-bindings",
      "Conditioned project keyframe must bind exactly referenceImage, prompt, seed, width, height, and outputPrefix, and at most secondReferenceImage.",
    );
  }
  return values;
}

function exactModelManifest(payload: WorkflowPackageJobPayload): boolean {
  return payload.contractVersion === WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    && payload.modelManifest.manifestSha256
      === QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST_SHA256
    && stableJsonSha256(payload.modelManifest)
      === stableJsonSha256(QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST);
}

function promptAuthorshipMatchesSource(
  evidence: PromptAuthorshipReceiptEvidence,
  source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
): boolean {
  if (
    evidence.projectId !== source.projectId
    || evidence.shotId !== source.shotId
    || evidence.currentPromptSha256 !== sha256Hex(source.rawPrompt)
  ) return false;
  if (evidence.kind === "exact") return source.promptAuthorshipPointer === null;
  return source.promptAuthorshipPointer !== null
    && stableJsonSha256(evidence.acceptance)
      === stableJsonSha256(source.promptAuthorshipPointer);
}

function sourceArtifactExtension(
  source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
  // Defaults to the FIRST character, so every existing call keeps its meaning.
  // The second character's artifact may be a different image format, and staging
  // it under the first one's extension would name the Run input a lie.
  authority: ProjectKeyframeConditionedImageAuthority = source.characterAuthority,
): string {
  const filename = authority.snapshot.sourceArtifact.ref.filename;
  const dot = filename.lastIndexOf(".");
  const extension = dot > -1 ? filename.slice(dot + 1).toLowerCase() : "";
  if (!/^[a-z0-9]{1,12}$/.test(extension)) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-bindings",
      "Conditioned project keyframe Source Artifact has no canonical input extension.",
    );
  }
  return extension;
}

export function projectKeyframeConditionedRunInputPlan(input: {
  readonly runId: string;
  readonly source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot;
}): WorkflowPackageRunInputLocatorPlan {
  const source = parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    input.source,
  );
  try {
    return planWorkflowPackageRunInputLocator({
      runId: input.runId,
      role: PROJECT_KEYFRAME_CONDITIONED_RUN_INPUT_ROLE,
      ordinal: PROJECT_KEYFRAME_CONDITIONED_RUN_INPUT_ORDINAL,
      sha256: source.characterAuthority.snapshot.sourceArtifact.artifactSha256,
      extension: sourceArtifactExtension(source),
    });
  } catch (error) {
    if (error instanceof ProjectKeyframeConditionedWorkflowPackageContractError) {
      throw error;
    }
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-bindings",
      "Conditioned project keyframe cannot derive its exact hash-bound Run input selector.",
      { cause: error },
    );
  }
}

/**
 * The second character's Run input locator, or null on a one-character source.
 *
 * Returning null rather than throwing is what lets every caller stay
 * version-agnostic: plan it, and if there is no second character there is
 * nothing to stage and nothing to bind.
 */
export function projectKeyframeConditionedSecondRunInputPlan(input: {
  readonly runId: string;
  readonly source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot;
}): WorkflowPackageRunInputLocatorPlan | null {
  const source = parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    input.source,
  );
  const second = conditionedSecondCharacterAuthority(source);
  if (!second) return null;
  try {
    return planWorkflowPackageRunInputLocator({
      runId: input.runId,
      role: PROJECT_KEYFRAME_CONDITIONED_SECOND_RUN_INPUT_ROLE,
      ordinal: PROJECT_KEYFRAME_CONDITIONED_SECOND_RUN_INPUT_ORDINAL,
      sha256: second.snapshot.sourceArtifact.artifactSha256,
      extension: sourceArtifactExtension(source, second),
    });
  } catch (error) {
    if (error instanceof ProjectKeyframeConditionedWorkflowPackageContractError) {
      throw error;
    }
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-bindings",
      "Conditioned project keyframe cannot derive the SECOND character's hash-bound Run input selector.",
      { cause: error },
    );
  }
}

/**
 * Which of the two hash-pinned Recipes this source belongs to.
 *
 * One place decides, so the payload, the compiler and the receipt can never
 * disagree about which graph ran -- a disagreement that would not fail loudly,
 * it would render one character and say two.
 */
export function projectKeyframeConditionedPackageFor(
  source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot,
): { readonly artifactId: string; readonly expectedRevisionId: string } {
  return conditionedSecondCharacterAuthority(source)
    ? {
      artifactId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_ID,
      expectedRevisionId:
        QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_TWO_REFERENCE_PACKAGE_REVISION,
    }
    : {
      artifactId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_ID,
      expectedRevisionId: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_PACKAGE_REVISION,
    };
}

function assertBindingValues(input: {
  readonly bindings: readonly WorkflowPackageBinding[];
  readonly source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot;
  readonly scope: ProjectKeyframeConditionedWorkflowPackageScope;
}): void {
  const values = bindingMap(input.bindings);
  const referenceImage = values.get("referenceImage");
  const expectedRunInput = projectKeyframeConditionedRunInputPlan({
    runId: input.scope.runId,
    source: input.source,
  });
  if (
    typeof referenceImage !== "string"
    || referenceImage !== expectedRunInput.selector
  ) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-bindings",
      "Conditioned project keyframe referenceImage must be the exact source-image ordinal-zero Run input selector derived from its frozen artifact hash.",
    );
  }
  /*
   * The second image is checked in BOTH directions. Present-when-expected stops
   * a two-character source rendering through one image; absent-when-not stops a
   * one-character payload smuggling a second person past a snapshot that does
   * not record one -- and the snapshot is what the receipt asserts.
   */
  const expectedSecond = projectKeyframeConditionedSecondRunInputPlan({
    runId: input.scope.runId,
    source: input.source,
  });
  const secondReferenceImage = values.get("secondReferenceImage");
  if (
    expectedSecond
      ? secondReferenceImage !== expectedSecond.selector
      : secondReferenceImage !== undefined
  ) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-bindings",
      "Conditioned project keyframe secondReferenceImage must be present exactly when the source freezes a second character, and must be that character's ordinal-one Run input selector.",
    );
  }
  if (
    values.get("prompt") !== input.source.rawPrompt
    || validatePromptText(values.get("prompt"), "executable") !== null
    || values.get("seed") !== input.source.seed
    || !Number.isSafeInteger(values.get("seed"))
    || (values.get("seed") as number) < 0
    || (values.get("seed") as number) > PROJECT_KEYFRAME_MAX_SEED
    || values.get("width") !== input.source.width
    || values.get("height") !== input.source.height
    || !Number.isSafeInteger(values.get("width"))
    || !Number.isSafeInteger(values.get("height"))
    || (values.get("width") as number) < PROJECT_KEYFRAME_MIN_DIMENSION
    || (values.get("height") as number) < PROJECT_KEYFRAME_MIN_DIMENSION
    || (values.get("width") as number) > PROJECT_KEYFRAME_MAX_DIMENSION
    || (values.get("height") as number) > PROJECT_KEYFRAME_MAX_DIMENSION
    || (values.get("width") as number) % PROJECT_KEYFRAME_DIMENSION_MULTIPLE !== 0
    || (values.get("height") as number) % PROJECT_KEYFRAME_DIMENSION_MULTIPLE !== 0
    || (values.get("width") as number) * (values.get("height") as number)
      > PROJECT_KEYFRAME_MAX_PIXELS
    || values.get("outputPrefix") !== projectKeyframeConditionedOutputPrefix(input.scope)
  ) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-bindings",
      "Conditioned project keyframe prompt, seed, raster, or Run-owned output prefix differs from its immutable source.",
    );
  }
}

export function assertProjectKeyframeConditionedWorkflowPackagePayload(
  value: unknown,
  expectedScope?: ProjectKeyframeConditionedWorkflowPackageScope,
): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-payload",
      "The conditioned project keyframe Workflow Package payload is malformed.",
      { cause: error },
    );
  }
  let source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot;
  try {
    source = parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
      payload.resource.sourceSnapshot,
    );
  } catch (error) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-payload",
      "The conditioned project keyframe source snapshot is malformed.",
      { cause: error },
    );
  }
  const secondAuthority = conditionedSecondCharacterAuthority(source);
  const values = bindingMap(payload.bindings);
  const outputPrefix = values.get("outputPrefix");
  const runId = typeof outputPrefix === "string"
    ? outputPrefix.slice(outputPrefix.lastIndexOf("/") + 1)
    : "";
  const scope = expectedScope ?? {
    projectId: source.projectId,
    shotId: source.shotId,
    runId,
  };
  assertScope(scope);
  if (
    payload.evidenceEpoch !== PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH
    || payload.resource.type !== PROJECT_KEYFRAME_RESOURCE_TYPE
    || payload.resource.id !== source.shotId
    || source.projectId !== scope.projectId
    || source.shotId !== scope.shotId
    || payload.resource.sourceSha256
      !== projectKeyframeConditionedWorkflowPackageSourceSha256(source)
    || payload.recipe.id !== PROJECT_KEYFRAME_CONDITIONED_RECIPE_ID
    || payload.recipe.version !== projectKeyframeConditionedRecipeFor(source).version
    /*
     * The package must be the one THIS SOURCE selects, not merely a package the
     * lane knows about. Accepting either id here would let a two-character
     * snapshot ride the one-reference graph -- which renders one person, emits a
     * receipt naming two, and fails nowhere.
     */
    || payload.package.artifactId
      !== projectKeyframeConditionedPackageFor(source).artifactId
    || payload.package.expectedRevisionId
      !== projectKeyframeConditionedPackageFor(source).expectedRevisionId
    || payload.engine !== "qwen-image-edit"
    || payload.output.role !== PROJECT_KEYFRAME_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
    || !exactModelManifest(payload)
  ) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-payload",
      "The conditioned project keyframe resource, Recipe, package revision, model bytes, engine, or output identity is unsupported.",
    );
  }
  const intent = record(payload.intent);
  const promptAuthorship = intent
    ? parsePromptAuthorshipEvidence(intent.promptAuthorship)
    : null;
  if (
    !intent
    /*
     * The intent's key set follows the source's shape, exactly as the bindings
     * do. A two-character Run whose intent named one character would under-report
     * who was in the frame -- and the intent is what the receipt carries.
     */
    || !exactKeys(intent, [
      "projectId",
      "shotId",
      "characterId",
      "sourceArtifactId",
      ...(secondAuthority ? ["secondCharacterId", "secondSourceArtifactId"] : []),
      "promptAuthorship",
      "recipeQualification",
      "runDiscipline",
    ])
    || intent.projectId !== source.projectId
    || intent.shotId !== source.shotId
    || intent.characterId !== source.characterAuthority.characterId
    || intent.sourceArtifactId
      !== source.characterAuthority.snapshot.sourceArtifact.artifactId
    || (secondAuthority
      ? intent.secondCharacterId !== secondAuthority.characterId
        || intent.secondSourceArtifactId
          !== secondAuthority.snapshot.sourceArtifact.artifactId
      : false)
    || intent.recipeQualification !== "candidate"
    || intent.runDiscipline !== "experiment"
    || !promptAuthorship
    || !promptAuthorshipMatchesSource(promptAuthorship, source)
  ) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-payload",
      "The conditioned project keyframe intent, character authority, or prompt authorship is invalid.",
    );
  }
  assertBindingValues({ bindings: payload.bindings, source, scope });
  return payload;
}

export function createProjectKeyframeConditionedWorkflowPackagePayload(input: {
  readonly runId: string;
  readonly source: ProjectKeyframeConditionedWorkflowPackageSourceSnapshot;
  readonly promptAuthorship: PromptAuthorshipReceiptEvidence;
}): WorkflowPackageJobPayload {
  const source = parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(input.source);
  const scope = {
    projectId: source.projectId,
    shotId: source.shotId,
    runId: input.runId,
  };
  assertScope(scope);
  const promptAuthorship = parsePromptAuthorshipEvidence(input.promptAuthorship);
  if (!promptAuthorship || !promptAuthorshipMatchesSource(promptAuthorship, source)) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-payload",
      "The conditioned project keyframe prompt authorship does not own the exact source prompt.",
    );
  }
  const runInput = projectKeyframeConditionedRunInputPlan({
    runId: input.runId,
    source,
  });
  /*
   * A second character means a DIFFERENT hash-pinned package with a different
   * slot map, not an extra argument to the same one. Both are chosen from the
   * source snapshot in one place, so the payload, the compiler and the receipt
   * cannot disagree about which graph ran -- a disagreement that would not fail
   * loudly, it would render one person and claim two.
   */
  const secondRunInput = projectKeyframeConditionedSecondRunInputPlan({
    runId: input.runId,
    source,
  });
  const chosenPackage = projectKeyframeConditionedPackageFor(source);
  const secondAuthority = conditionedSecondCharacterAuthority(source);
  return assertProjectKeyframeConditionedWorkflowPackagePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    evidenceEpoch: PROJECT_KEYFRAME_CONDITIONED_EVIDENCE_EPOCH,
    resource: {
      type: PROJECT_KEYFRAME_RESOURCE_TYPE,
      id: source.shotId,
      sourceSnapshot: source,
      sourceSha256: projectKeyframeConditionedWorkflowPackageSourceSha256(source),
    },
    intent: {
      projectId: source.projectId,
      shotId: source.shotId,
      characterId: source.characterAuthority.characterId,
      sourceArtifactId: source.characterAuthority.snapshot.sourceArtifact.artifactId,
      ...(secondAuthority
        ? {
          secondCharacterId: secondAuthority.characterId,
          secondSourceArtifactId:
            secondAuthority.snapshot.sourceArtifact.artifactId,
        }
        : {}),
      promptAuthorship,
      recipeQualification: "candidate",
      runDiscipline: "experiment",
    },
    recipe: projectKeyframeConditionedRecipeFor(source),
    package: chosenPackage,
    bindings: [
      { slotId: "referenceImage", value: runInput.selector },
      { slotId: "prompt", value: source.rawPrompt },
      { slotId: "seed", value: source.seed },
      { slotId: "width", value: source.width },
      { slotId: "height", value: source.height },
      {
        slotId: "outputPrefix",
        value: projectKeyframeConditionedOutputPrefix(scope),
      },
      // Appended, never interleaved: a one-character payload's binding list is
      // byte-identical to what it was before #69.
      ...(secondRunInput
        ? [{ slotId: "secondReferenceImage", value: secondRunInput.selector }]
        : []),
    ],
    engine: "qwen-image-edit",
    output: {
      role: PROJECT_KEYFRAME_OUTPUT_ROLE,
      mediaKind: "image",
      cardinality: "one",
    },
    modelManifest: QWEN_IMAGE_EDIT_2511_PROJECT_KEYFRAME_MODEL_MANIFEST,
  }, scope);
}

export function projectKeyframeConditionedWorkflowPackageSource(
  payload: WorkflowPackageJobPayload,
): ProjectKeyframeConditionedWorkflowPackageSourceSnapshot {
  return parseProjectKeyframeConditionedWorkflowPackageSourceSnapshot(
    assertProjectKeyframeConditionedWorkflowPackagePayload(payload).resource.sourceSnapshot,
  );
}

export function assertProjectKeyframeConditionedWorkflowPackageRunIdentity(
  payload: WorkflowPackageJobPayload,
  run: {
    readonly id: string;
    readonly projectId: string;
    readonly shotId: string | null;
    readonly stage: string | null;
    readonly resourceType: string;
    readonly resourceId: string;
  },
): void {
  const source = projectKeyframeConditionedWorkflowPackageSource(payload);
  if (
    run.shotId === null
    || run.stage !== "keyframe"
    || run.resourceType !== PROJECT_KEYFRAME_RESOURCE_TYPE
    || run.resourceType !== payload.resource.type
    || run.resourceId !== source.shotId
    || run.projectId !== source.projectId
    || run.shotId !== source.shotId
  ) {
    throw new ProjectKeyframeConditionedWorkflowPackageContractError(
      "invalid-payload",
      "The conditioned project keyframe indexed Run disagrees with its project, Shot, resource, or stage.",
    );
  }
  assertProjectKeyframeConditionedWorkflowPackagePayload(payload, {
    projectId: source.projectId,
    shotId: source.shotId,
    runId: run.id,
  });
}
