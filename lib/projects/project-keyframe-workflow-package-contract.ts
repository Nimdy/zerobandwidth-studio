import "server-only";

import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import {
  Z_IMAGE_TURBO_MODEL_MANIFEST,
  Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256,
} from "@/lib/comfy/z-image-turbo";
import {
  WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION,
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";
import {
  parsePromptAuthorshipEvidence,
  type PromptAuthorshipReceiptEvidence,
} from "@/lib/projects/prompt-authorship-evidence-server";
import {
  validatePromptText,
} from "@/lib/projects/prompt-text";
import {
  parseProjectKeyframeWorkflowPackageSourceSnapshot,
  projectKeyframeWorkflowPackageSourceSha256,
  type ProjectKeyframeWorkflowPackageSourceSnapshot,
} from "@/lib/projects/project-keyframe-workflow-package-snapshot";

export const PROJECT_KEYFRAME_RESOURCE_TYPE = "project-keyframe" as const;
export const PROJECT_KEYFRAME_EVIDENCE_EPOCH =
  "generation-receipt-v1:2026-07-13" as const;
export const PROJECT_KEYFRAME_RECIPE_ID = "project-keyframe-plain" as const;
export const PROJECT_KEYFRAME_RECIPE_VERSION = "1" as const;
export const PROJECT_KEYFRAME_RECIPE_REVISION =
  `${PROJECT_KEYFRAME_RECIPE_ID}@${PROJECT_KEYFRAME_RECIPE_VERSION}` as const;
export const PROJECT_KEYFRAME_PACKAGE_ID = "z-image-turbo" as const;
export const PROJECT_KEYFRAME_PACKAGE_SHA256 =
  "3574754a502ca891c59a6eee51e029ef3eabe83c74516b31de57f7fab6f366c4" as const;
export const PROJECT_KEYFRAME_PACKAGE_REVISION =
  `${PROJECT_KEYFRAME_PACKAGE_ID}@sha256:${PROJECT_KEYFRAME_PACKAGE_SHA256}` as const;
export const PROJECT_KEYFRAME_OUTPUT_ROLE = "generated-image" as const;
export const PROJECT_KEYFRAME_BINDING_IDS = Object.freeze([
  "prompt",
  "seed",
  "width",
  "height",
  "outputPrefix",
] as const);

export const PROJECT_KEYFRAME_MAX_SEED = 2_147_483_647;
export const PROJECT_KEYFRAME_MIN_DIMENSION = 256;
export const PROJECT_KEYFRAME_MAX_DIMENSION = 2_048;
export const PROJECT_KEYFRAME_DIMENSION_MULTIPLE = 32;
export const PROJECT_KEYFRAME_MAX_PIXELS = 2_097_152;

const SAFE_PATH_TOKEN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export interface ProjectKeyframeWorkflowPackageScope {
  /** Immutable project identity used in the Recipe-owned output path. */
  readonly projectId: string;
  readonly shotId: string;
}

export interface ProjectKeyframeWorkflowPackageValues {
  readonly prompt: string;
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly outputPrefix: string;
}

export type ProjectKeyframeWorkflowPackageBindings = readonly [
  Readonly<{ slotId: "prompt"; value: string }>,
  Readonly<{ slotId: "seed"; value: number }>,
  Readonly<{ slotId: "width"; value: number }>,
  Readonly<{ slotId: "height"; value: number }>,
  Readonly<{ slotId: "outputPrefix"; value: string }>,
];

export class ProjectKeyframeWorkflowPackageContractError extends Error {
  readonly code:
    | "invalid-request"
    | "invalid-scope"
    | "invalid-bindings"
    | "invalid-payload";

  constructor(
    code: ProjectKeyframeWorkflowPackageContractError["code"],
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "ProjectKeyframeWorkflowPackageContractError";
    this.code = code;
  }
}

export type ProjectKeyframeWorkflowPackageRequest = Readonly<Record<never, never>>;

/**
 * This first sovereign Recipe has no caller-overridable controls. Empty bytes
 * and `{}` mean “render the exact stored Shot”; every supplied key is rejected
 * so the cockpit cannot imply that an undeclared setting reached ComfyUI.
 */
export function parseProjectKeyframeWorkflowPackageRequest(
  rawBody: string,
): ProjectKeyframeWorkflowPackageRequest {
  if (typeof rawBody !== "string") {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-request",
      "The project keyframe request body must be JSON.",
    );
  }
  let value: unknown = {};
  if (rawBody.trim().length > 0) {
    try {
      value = JSON.parse(rawBody) as unknown;
    } catch (error) {
      throw new ProjectKeyframeWorkflowPackageContractError(
        "invalid-request",
        "The project keyframe request body is not valid JSON.",
        { cause: error },
      );
    }
  }
  if (
    value === null
    || typeof value !== "object"
    || Array.isArray(value)
  ) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-request",
      "The project keyframe request body must be an empty JSON object.",
    );
  }
  const controls = Object.keys(value);
  if (controls.length > 0) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-request",
      `Unsupported project keyframe setting${controls.length === 1 ? "" : "s"}: ${controls.join(", ")}.`,
    );
  }
  return Object.freeze({});
}

function validPathToken(value: unknown): value is string {
  return typeof value === "string" && SAFE_PATH_TOKEN.test(value);
}

function assertScope(
  scope: ProjectKeyframeWorkflowPackageScope,
): ProjectKeyframeWorkflowPackageScope {
  if (
    !scope
    || typeof scope !== "object"
    || Array.isArray(scope)
    || !validPathToken(scope.projectId)
    || !validPathToken(scope.shotId)
  ) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-scope",
      "Project and shot identifiers must be safe non-empty path tokens of at most 128 characters.",
    );
  }
  return scope;
}

function validSeed(value: unknown): value is number {
  return (
    Number.isSafeInteger(value)
    && (value as number) >= 0
    && (value as number) <= PROJECT_KEYFRAME_MAX_SEED
  );
}

function validDimension(value: unknown): value is number {
  return (
    Number.isSafeInteger(value)
    && (value as number) >= PROJECT_KEYFRAME_MIN_DIMENSION
    && (value as number) <= PROJECT_KEYFRAME_MAX_DIMENSION
    && (value as number) % PROJECT_KEYFRAME_DIMENSION_MULTIPLE === 0
  );
}

function assertValues(
  value: ProjectKeyframeWorkflowPackageValues,
  expectedOutputPrefix: string,
): ProjectKeyframeWorkflowPackageValues {
  const promptError = validatePromptText(value.prompt, "executable");
  if (promptError !== null) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-bindings",
      `The project keyframe prompt is invalid: ${promptError}`,
    );
  }
  if (!validSeed(value.seed)) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-bindings",
      `The project keyframe seed must be an integer from 0 to ${PROJECT_KEYFRAME_MAX_SEED}.`,
    );
  }
  if (
    !validDimension(value.width)
    || !validDimension(value.height)
    || value.width * value.height > PROJECT_KEYFRAME_MAX_PIXELS
  ) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-bindings",
      `Project keyframe dimensions must be multiples of ${PROJECT_KEYFRAME_DIMENSION_MULTIPLE} from ${PROJECT_KEYFRAME_MIN_DIMENSION} to ${PROJECT_KEYFRAME_MAX_DIMENSION}, with at most ${PROJECT_KEYFRAME_MAX_PIXELS} pixels.`,
    );
  }
  if (value.outputPrefix !== expectedOutputPrefix) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-bindings",
      "The project keyframe output prefix must equal the deterministic Recipe-owned prefix.",
    );
  }
  return value;
}

/** System-owned ComfyUI prefix; no caller-provided path separators are allowed. */
export function projectKeyframeOutputPrefix(
  scope: ProjectKeyframeWorkflowPackageScope,
): string {
  const checked = assertScope(scope);
  return `keyframe/projects/${checked.projectId}/shots/${checked.shotId}`;
}

/**
 * Bind the five and only five Declared Slots in the pinned Z-Image package.
 * This does not create a Run, claim persistence ownership, or adopt its output.
 */
export function createProjectKeyframeWorkflowPackageBindings(
  input: Omit<ProjectKeyframeWorkflowPackageValues, "outputPrefix">
    & ProjectKeyframeWorkflowPackageScope,
): ProjectKeyframeWorkflowPackageBindings {
  const scope = {
    projectId: input.projectId,
    shotId: input.shotId,
  };
  const outputPrefix = projectKeyframeOutputPrefix(scope);
  const values = assertValues({
    prompt: input.prompt,
    seed: input.seed,
    width: input.width,
    height: input.height,
    outputPrefix,
  }, outputPrefix);
  return Object.freeze([
    Object.freeze({ slotId: "prompt", value: values.prompt }),
    Object.freeze({ slotId: "seed", value: values.seed }),
    Object.freeze({ slotId: "width", value: values.width }),
    Object.freeze({ slotId: "height", value: values.height }),
    Object.freeze({ slotId: "outputPrefix", value: values.outputPrefix }),
  ] as const);
}

/** Validate exact slot membership, values, limits, and the system-owned prefix. */
export function assertProjectKeyframeWorkflowPackageBindings(
  bindings: readonly WorkflowPackageBinding[],
  scope: ProjectKeyframeWorkflowPackageScope,
): ProjectKeyframeWorkflowPackageValues {
  const expectedOutputPrefix = projectKeyframeOutputPrefix(scope);
  if (!Array.isArray(bindings)) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-bindings",
      "Project keyframe Workflow Package bindings must be an array.",
    );
  }
  const values = new Map<string, unknown>();
  for (const binding of bindings) {
    if (
      !binding
      || typeof binding !== "object"
      || Array.isArray(binding)
      || !Object.hasOwn(binding, "slotId")
      || typeof binding.slotId !== "string"
      || !Object.hasOwn(binding, "value")
      || Object.keys(binding).length !== 2
      || values.has(binding.slotId)
    ) {
      throw new ProjectKeyframeWorkflowPackageContractError(
        "invalid-bindings",
        "Project keyframe Workflow Package bindings are malformed or duplicated.",
      );
    }
    values.set(binding.slotId, binding.value);
  }
  if (
    values.size !== PROJECT_KEYFRAME_BINDING_IDS.length
    || PROJECT_KEYFRAME_BINDING_IDS.some((slotId) => !values.has(slotId))
  ) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-bindings",
      "The project keyframe Workflow Package must bind exactly prompt, seed, width, height, and outputPrefix.",
    );
  }
  return assertValues({
    prompt: values.get("prompt") as string,
    seed: values.get("seed") as number,
    width: values.get("width") as number,
    height: values.get("height") as number,
    outputPrefix: values.get("outputPrefix") as string,
  }, expectedOutputPrefix);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function promptAuthorshipMatchesSource(
  evidence: PromptAuthorshipReceiptEvidence,
  source: ProjectKeyframeWorkflowPackageSourceSnapshot,
): boolean {
  if (
    evidence.projectId !== source.projectId
    || evidence.shotId !== source.shotId
    || evidence.currentPromptSha256 !== sha256Hex(source.rawPrompt)
  ) return false;
  if (evidence.kind === "exact") {
    return source.promptAuthorshipPointer === null;
  }
  return source.promptAuthorshipPointer !== null
    && stableJsonSha256(evidence.acceptance)
      === stableJsonSha256(source.promptAuthorshipPointer);
}

/** Validate the complete immutable source, authorship, intent, and five slots. */
function assertProjectKeyframePlainWorkflowPackagePayloadWithReadPolicy(
  value: unknown,
  expectedScope?: ProjectKeyframeWorkflowPackageScope,
  allowLegacyRead = false,
): WorkflowPackageJobPayload {
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-payload",
      "The project keyframe Workflow Package payload is malformed.",
      { cause: error },
    );
  }
  let source: ProjectKeyframeWorkflowPackageSourceSnapshot;
  try {
    source = parseProjectKeyframeWorkflowPackageSourceSnapshot(
      payload.resource.sourceSnapshot,
    );
  } catch (error) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-payload",
      "The project keyframe Workflow Package source snapshot is malformed.",
      { cause: error },
    );
  }
  const checkedScope = expectedScope ? assertScope(expectedScope) : {
    projectId: source.projectId,
    shotId: source.shotId,
  };
  if (
    !(
      payload.contractVersion === WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
      && payload.modelManifest.manifestSha256 === Z_IMAGE_TURBO_MODEL_MANIFEST_SHA256
      || allowLegacyRead
        && payload.contractVersion === WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION
    )
    || payload.evidenceEpoch !== PROJECT_KEYFRAME_EVIDENCE_EPOCH
    || payload.resource.type !== PROJECT_KEYFRAME_RESOURCE_TYPE
    || payload.resource.id !== checkedScope.shotId
    || source.projectId !== checkedScope.projectId
    || source.shotId !== checkedScope.shotId
    || payload.resource.sourceSha256
      !== projectKeyframeWorkflowPackageSourceSha256(source)
    || payload.recipe.id !== PROJECT_KEYFRAME_RECIPE_ID
    || payload.recipe.version !== PROJECT_KEYFRAME_RECIPE_VERSION
    || payload.package.artifactId !== PROJECT_KEYFRAME_PACKAGE_ID
    || payload.package.expectedRevisionId !== PROJECT_KEYFRAME_PACKAGE_REVISION
    || payload.engine !== "z-image"
    || payload.output.role !== PROJECT_KEYFRAME_OUTPUT_ROLE
    || payload.output.mediaKind !== "image"
    || payload.output.cardinality !== "one"
  ) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-payload",
      "The project keyframe resource, Recipe, package revision, engine, or output identity is unsupported.",
    );
  }

  const intent = record(payload.intent);
  const request = record(intent?.request);
  const promptAuthorship = intent
    ? parsePromptAuthorshipEvidence(intent.promptAuthorship)
    : null;
  if (
    !intent
    || !exactKeys(intent, ["projectId", "shotId", "request", "promptAuthorship"])
    || intent.projectId !== source.projectId
    || intent.shotId !== source.shotId
    || !request
    || !exactKeys(request, [])
    || !promptAuthorship
    || !promptAuthorshipMatchesSource(promptAuthorship, source)
  ) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-payload",
      "The project keyframe intent, prompt authorship, or source cross-links are invalid.",
    );
  }

  const bindings = assertProjectKeyframeWorkflowPackageBindings(
    payload.bindings,
    checkedScope,
  );
  if (
    bindings.prompt !== source.rawPrompt
    || bindings.seed !== source.seed
    || bindings.width !== source.width
    || bindings.height !== source.height
  ) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-payload",
      "The project keyframe bindings differ from the exact immutable Shot source.",
    );
  }
  return payload;
}

/** Strict authority for every new admission and execution path. */
export function assertProjectKeyframePlainWorkflowPackagePayload(
  value: unknown,
  expectedScope?: ProjectKeyframeWorkflowPackageScope,
): WorkflowPackageJobPayload {
  return assertProjectKeyframePlainWorkflowPackagePayloadWithReadPolicy(
    value,
    expectedScope,
    false,
  );
}

/** Read-only projection of historical v1 evidence; never execution authority. */
export function projectProjectKeyframePlainWorkflowPackagePayload(
  value: unknown,
  expectedScope?: ProjectKeyframeWorkflowPackageScope,
): WorkflowPackageJobPayload {
  return assertProjectKeyframePlainWorkflowPackagePayloadWithReadPolicy(
    value,
    expectedScope,
    true,
  );
}

export interface CreateProjectKeyframeWorkflowPackagePayloadInput {
  readonly source: ProjectKeyframeWorkflowPackageSourceSnapshot;
  readonly promptAuthorship: PromptAuthorshipReceiptEvidence;
}

/** Construct once from server-resolved Shot facts, then reparse immediately. */
export function createProjectKeyframeWorkflowPackagePayload(
  input: CreateProjectKeyframeWorkflowPackagePayloadInput,
): WorkflowPackageJobPayload {
  const source = parseProjectKeyframeWorkflowPackageSourceSnapshot(input.source);
  const promptAuthorship = parsePromptAuthorshipEvidence(input.promptAuthorship);
  if (!promptAuthorship || !promptAuthorshipMatchesSource(promptAuthorship, source)) {
    throw new ProjectKeyframeWorkflowPackageContractError(
      "invalid-payload",
      "The project keyframe prompt authorship evidence does not own the exact source prompt.",
    );
  }
  return assertProjectKeyframePlainWorkflowPackagePayload({
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    modelManifest: Z_IMAGE_TURBO_MODEL_MANIFEST,
    evidenceEpoch: PROJECT_KEYFRAME_EVIDENCE_EPOCH,
    resource: {
      type: PROJECT_KEYFRAME_RESOURCE_TYPE,
      id: source.shotId,
      sourceSnapshot: source,
      sourceSha256: projectKeyframeWorkflowPackageSourceSha256(source),
    },
    intent: {
      projectId: source.projectId,
      shotId: source.shotId,
      request: {},
      promptAuthorship,
    },
    recipe: {
      id: PROJECT_KEYFRAME_RECIPE_ID,
      version: PROJECT_KEYFRAME_RECIPE_VERSION,
    },
    package: {
      artifactId: PROJECT_KEYFRAME_PACKAGE_ID,
      expectedRevisionId: PROJECT_KEYFRAME_PACKAGE_REVISION,
    },
    bindings: createProjectKeyframeWorkflowPackageBindings({
      projectId: source.projectId,
      shotId: source.shotId,
      prompt: source.rawPrompt,
      seed: source.seed,
      width: source.width,
      height: source.height,
    }),
    engine: "z-image",
    output: {
      role: PROJECT_KEYFRAME_OUTPUT_ROLE,
      mediaKind: "image",
      cardinality: "one",
    },
  }, {
    projectId: source.projectId,
    shotId: source.shotId,
  });
}
