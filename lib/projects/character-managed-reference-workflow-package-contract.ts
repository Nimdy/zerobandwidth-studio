import "server-only";

import {
  characterManagedReferencePackage,
} from "@/lib/comfy/character-managed-reference-package";
import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import { WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE } from "@/lib/comfy/workflow-package-run-input-plan";
import type {
  CharacterManagedReferenceCandidate,
  CharacterManagedReferenceCandidateAcceptance,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  characterManagedReferenceProofMatchesCandidate,
  parseStoredCharacterManagedReferenceAcceptanceJson,
  parseStoredCharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  characterManagedReferenceRecipeIsCatalogued,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
  composeCharacterManagedReferencePrompt,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  characterManagedReferenceRunAuthorizationProof,
  type CharacterManagedReferenceRunAuthorizationProof,
} from "@/lib/projects/character-managed-reference-run-authorization";
import {
  WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
  parseWorkflowPackageJobPayload,
  type WorkflowPackageJobPayload,
} from "@/lib/projects/workflow-package-job-contract";

export const CHARACTER_MANAGED_REFERENCE_OUTPUT_ROLE = "generated-image" as const;

const SHA256 = /^[0-9a-f]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RUN_PROOF_KEYS = [
  "acceptanceId",
  "acceptanceSha256",
  "candidateId",
  "candidateSha256",
  "characterRevision",
  "exactPromptSha256",
  "intentSha256",
  "sourceSnapshotSha256",
  "targetSlotSnapshotSha256",
] as const;
const SOURCE_KEYS = ["acceptance", "candidate"] as const;
const INTENT_KEYS = [
  "acceptanceId",
  "acceptanceSha256",
  "candidateId",
  "candidateSha256",
  "recipeQualification",
  "runDiscipline",
] as const;
function bindingIds(definition: CharacterManagedReferenceRecipe): readonly string[] {
  return [
    "referenceImage",
    ...(definition.supportingSourceRules ?? []).map((rule) =>
      characterManagedReferenceSupportingSlotId(rule.role)),
    "prompt",
    "seed",
    // A version that declares a canvas (registry 15) binds it; a retired one
    // has no size slot to bind, and the package decides from Image 1's bucket.
    ...(definition.canvas ? ["width", "height"] : []),
    "outputPrefix",
  ];
}

/*
 * The canvas a Recipe declares is a compile-time constant on a catalogued
 * definition; whether it sits on the fork's grid and under its ceiling is held
 * by tests/character-managed-reference-canvas.test.mjs against the keyframe
 * contract's numbers. A runtime guard here could never fire (found in review,
 * 2026-09-05 evening), so there is none: the payload must bind exactly it.
 */
export function characterManagedReferenceSupportingSlotId(role: string): string {
  if (role === "rear-view-image") return "rearViewImage";
  if (role === "wardrobe-image") return "wardrobeImage";
  throw new Error(`Unsupported managed Character supporting artifact role ${role}.`);
}

export interface CharacterManagedReferenceWorkflowPackageSourceSnapshot<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly candidate: CharacterManagedReferenceCandidate<TDefinition>;
  readonly acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>;
}

export type CharacterManagedReferenceWorkflowPackageContractErrorCode =
  | "invalid-request"
  | "invalid-source"
  | "invalid-payload";

export class CharacterManagedReferenceWorkflowPackageContractError extends Error {
  readonly code: CharacterManagedReferenceWorkflowPackageContractErrorCode;
  readonly targetView: CharacterManagedReferenceRecipe["targetView"];

  constructor(input: {
    definition: CharacterManagedReferenceRecipe;
    code: CharacterManagedReferenceWorkflowPackageContractErrorCode;
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterManagedReferenceWorkflowPackageContractError";
    this.code = input.code;
    this.targetView = input.definition.targetView;
  }
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live or retired, from the closed catalog: evidence written under a version
  // is read, reviewed and adopted under that version, never a definition from
  // outside the catalog (2026-09-05).
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new CharacterManagedReferenceWorkflowPackageContractError({
      definition,
      code: "invalid-source",
      message:
        "Managed Character reference Workflow Package requires an exact closed-registry Recipe definition.",
    });
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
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

function contractError(
  definition: CharacterManagedReferenceRecipe,
  code: CharacterManagedReferenceWorkflowPackageContractErrorCode,
  message: string,
  cause?: unknown,
): CharacterManagedReferenceWorkflowPackageContractError {
  return new CharacterManagedReferenceWorkflowPackageContractError({
    definition,
    code,
    message,
    cause,
  });
}

function validProof(value: unknown): value is CharacterManagedReferenceRunAuthorizationProof {
  const proof = record(value);
  return !!proof
    && exactKeys(proof, RUN_PROOF_KEYS)
    && typeof proof.candidateId === "string"
    && UUID_V4.test(proof.candidateId)
    && typeof proof.acceptanceId === "string"
    && UUID_V4.test(proof.acceptanceId)
    && typeof proof.characterRevision === "string"
    && proof.characterRevision.trim().length > 0
    && proof.characterRevision.length <= 200
    && [
      proof.candidateSha256,
      proof.acceptanceSha256,
      proof.exactPromptSha256,
      proof.intentSha256,
      proof.sourceSnapshotSha256,
      proof.targetSlotSnapshotSha256,
    ].every((digest) => typeof digest === "string" && SHA256.test(digest));
}

export function parseCharacterManagedReferenceRunAuthorizationRequest<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  rawBody: string,
): CharacterManagedReferenceRunAuthorizationProof {
  exactDefinition(definition);
  if (typeof rawBody !== "string" || rawBody.trim().length === 0) {
    throw contractError(
      definition,
      "invalid-request",
      `${subject(definition)} Run authorization must be prompt-free hash-bound JSON.`,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody) as unknown;
  } catch (error) {
    throw contractError(
      definition,
      "invalid-request",
      `${subject(definition)} Run authorization is not valid JSON.`,
      error,
    );
  }
  if (!validProof(parsed)) {
    throw contractError(
      definition,
      "invalid-request",
      `${subject(definition)} Run authorization is malformed, incomplete, or contains unsupported fields.`,
    );
  }
  return Object.freeze({ ...parsed });
}

function acceptanceProof<TDefinition extends CharacterManagedReferenceRecipe>(
  acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>,
): {
  readonly candidateId: string;
  readonly candidateSha256: string;
  readonly exactPromptSha256: string;
  readonly intentSha256: string;
  readonly sourceSnapshotSha256: string;
  readonly targetSlotSnapshotSha256: string;
  readonly characterRevision: string;
} {
  return {
    candidateId: acceptance.candidateId,
    candidateSha256: acceptance.candidateSha256,
    exactPromptSha256: acceptance.exactPromptSha256,
    intentSha256: acceptance.intentSha256,
    sourceSnapshotSha256: acceptance.sourceSnapshotSha256,
    targetSlotSnapshotSha256: acceptance.targetSlotSnapshotSha256,
    characterRevision: acceptance.characterRevision,
  };
}

function sourceSnapshot<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  value: unknown,
): CharacterManagedReferenceWorkflowPackageSourceSnapshot<TDefinition> {
  const source = record(value);
  const candidate = source && parseStoredCharacterManagedReferenceCandidate(
    definition,
    source.candidate,
  );
  const acceptance = source
    && parseStoredCharacterManagedReferenceAcceptanceJson(
      definition,
      JSON.stringify(source.acceptance),
    );
  if (
    !source
    || !exactKeys(source, SOURCE_KEYS)
    || !candidate
    || !acceptance
    || acceptance.characterId !== candidate.characterId
    || acceptance.candidateId !== candidate.id
    || acceptance.candidateSha256 !== candidate.candidateSha256
    || !characterManagedReferenceProofMatchesCandidate(
      definition,
      acceptanceProof(acceptance),
      candidate,
    )
  ) {
    throw contractError(
      definition,
      "invalid-payload",
      `${subject(definition)} Workflow Package source must contain one exact accepted candidate.`,
    );
  }
  return Object.freeze({ candidate, acceptance });
}

export function characterManagedReferenceWorkflowPackageSourceSha256<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  source: CharacterManagedReferenceWorkflowPackageSourceSnapshot<TDefinition>,
): string {
  return stableJsonSha256(sourceSnapshot(definition, source));
}

function bindingMap(
  definition: CharacterManagedReferenceRecipe,
  bindings: readonly WorkflowPackageBinding[],
): Map<string, unknown> {
  const expectedIds = bindingIds(definition);
  if (
    bindings.length !== expectedIds.length
    || expectedIds.some((id) =>
      !bindings.some((binding) => binding.slotId === id))
  ) {
    throw contractError(
      definition,
      "invalid-payload",
      `${subject(definition)} Workflow Package must bind exactly ${expectedIds.join(", ")}.`,
    );
  }
  return new Map(bindings.map((binding) => [binding.slotId, binding.value]));
}

function exactModelManifest(
  definition: CharacterManagedReferenceRecipe,
  payload: WorkflowPackageJobPayload,
): boolean {
  const expected = characterManagedReferencePackage(definition);
  return payload.contractVersion === WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    && payload.modelManifest.manifestSha256
      === expected.modelManifestSha256
    && stableJsonSha256(payload.modelManifest)
      === stableJsonSha256(expected.modelManifest);
}

export function characterManagedReferenceOutputPrefix<
  TDefinition extends CharacterManagedReferenceRecipe,
>(definition: TDefinition, runId: string): string {
  exactDefinition(definition);
  if (!UUID_V4.test(runId)) {
    throw contractError(
      definition,
      "invalid-source",
      `${subject(definition)} Run id must be a server-reserved UUID v4.`,
    );
  }
  return `${definition.outputNamespace}/${runId}`;
}

export function assertCharacterManagedReferenceWorkflowPackagePayload<
  TDefinition extends CharacterManagedReferenceRecipe,
>(definition: TDefinition, value: unknown): WorkflowPackageJobPayload {
  exactDefinition(definition);
  let payload: WorkflowPackageJobPayload;
  try {
    payload = parseWorkflowPackageJobPayload(value);
  } catch (error) {
    throw contractError(
      definition,
      "invalid-payload",
      `${subject(definition)} Workflow Package payload is malformed.`,
      error,
    );
  }
  const expectedPackage = characterManagedReferencePackage(definition);
  if (
    payload.evidenceEpoch !== definition.evidenceEpoch
    || payload.resource.type !== definition.resourceType
    || payload.recipe.id !== definition.recipe.id
    || payload.recipe.version !== definition.recipe.version
    || payload.package.artifactId !== expectedPackage.packageId
    || payload.package.expectedRevisionId !== expectedPackage.packageRevision
    // The guardian's model family the definition's package runs in: Qwen for
    // every Qwen version, the small-model family for klein (2026-09-28).
    || payload.engine !== expectedPackage.jobEngine
    || payload.output.role !== definition.artifacts.output.role
    || payload.output.mediaKind !== definition.artifacts.output.mediaKind
    || payload.output.cardinality !== definition.artifacts.output.cardinality
    || !exactModelManifest(definition, payload)
  ) {
    throw contractError(
      definition,
      "invalid-payload",
      `${subject(definition)} Recipe, package revision, model bytes, engine, or output identity is unsupported.`,
    );
  }
  const source = sourceSnapshot(definition, payload.resource.sourceSnapshot);
  if (
    source.candidate.characterId !== payload.resource.id
    || characterManagedReferenceWorkflowPackageSourceSha256(definition, source)
      !== payload.resource.sourceSha256
  ) {
    throw contractError(
      definition,
      "invalid-payload",
      `${subject(definition)} resource identity or source hash is inconsistent.`,
    );
  }
  const intent = record(payload.intent);
  if (
    !intent
    || !exactKeys(intent, INTENT_KEYS)
    || intent.candidateId !== source.candidate.id
    || intent.candidateSha256 !== source.candidate.candidateSha256
    || intent.acceptanceId !== source.acceptance.id
    || intent.acceptanceSha256 !== source.acceptance.acceptanceSha256
    || intent.recipeQualification !== "candidate"
    || intent.runDiscipline !== "experiment"
  ) {
    throw contractError(
      definition,
      "invalid-payload",
      `${subject(definition)} immutable intent does not match its accepted candidate.`,
    );
  }
  const bindings = bindingMap(definition, payload.bindings);
  const referenceImage = bindings.get("referenceImage");
  if (
    typeof referenceImage !== "string"
    || !referenceImage.startsWith(`${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/`)
    || referenceImage.includes("..")
  ) {
    throw contractError(
      definition,
      "invalid-payload",
      `${subject(definition)} referenceImage must be a canonical Run-owned input selector.`,
    );
  }
  for (const rule of definition.supportingSourceRules ?? []) {
    const slotId = characterManagedReferenceSupportingSlotId(rule.role);
    const selector = bindings.get(slotId);
    if (
      typeof selector !== "string"
      || !selector.startsWith(`${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/`)
      || selector.includes("..")
    ) {
      throw contractError(
        definition,
        "invalid-payload",
        `${subject(definition)} ${slotId} must be a canonical Run-owned input selector.`,
      );
    }
  }
  // The prompt is RECOMPOSED from the Recipe and the candidate's own stored
  // description, then compared byte for byte, the way the z-image reference
  // lane recompiles its prompt. A retired version composes to its fixed text.
  // An "artist-edited" candidate binds the artist's own bytes (2026-09-28):
  // `sourceSnapshot` above parsed it under this definition, which refuses the
  // label on a lane that does not take words, recomposes the default it
  // replaced and checks that hash, so here its words are compared, never
  // composed, and never trimmed.
  const expectedPrompt = source.candidate.recipe.promptOrigin === "artist-edited"
    ? source.candidate.intent.exactPrompt
    : composeCharacterManagedReferencePrompt(
      definition,
      source.candidate.intent.subjectDescription ?? null,
    );
  if (
    bindings.get("prompt") !== expectedPrompt
    || source.candidate.intent.exactPrompt !== expectedPrompt
    || source.candidate.intent.exactPromptSha256 !== sha256Hex(expectedPrompt)
    || bindings.get("seed") !== source.candidate.intent.seed
  ) {
    throw contractError(
      definition,
      "invalid-payload",
      `${subject(definition)} prompt or seed differs from the accepted fixed Recipe.`,
    );
  }
  if (definition.canvas) {
    // The declared canvas is a Recipe fact, hashed into the registry's
    // identity; the Run binds exactly it, on the fork's grid.
    if (
      bindings.get("width") !== definition.canvas.width
      || bindings.get("height") !== definition.canvas.height
    ) {
      throw contractError(
        definition,
        "invalid-payload",
        `${subject(definition)} canvas differs from the ${definition.canvas.width}x${definition.canvas.height} the Recipe declares.`,
      );
    }
  }
  const outputPrefix = bindings.get("outputPrefix");
  if (
    typeof outputPrefix !== "string"
    || !outputPrefix.startsWith(`${definition.outputNamespace}/`)
    || !UUID_V4.test(outputPrefix.slice(outputPrefix.lastIndexOf("/") + 1))
  ) {
    throw contractError(
      definition,
      "invalid-payload",
      `${subject(definition)} outputPrefix is not bound to a server-reserved Run id.`,
    );
  }
  return payload;
}

export function assertCharacterManagedReferenceWorkflowPackageRunIdentity<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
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
  const parsed = assertCharacterManagedReferenceWorkflowPackagePayload(
    definition,
    payload,
  );
  const bindings = bindingMap(definition, parsed.bindings);
  const referenceImage = bindings.get("referenceImage");
  const runInputSelectors = [
    referenceImage,
    ...(definition.supportingSourceRules ?? []).map((rule) =>
      bindings.get(characterManagedReferenceSupportingSlotId(rule.role))),
  ];
  if (
    run.projectId !== "__library__"
    || run.shotId !== null
    || run.stage !== null
    || run.resourceType !== definition.resourceType
    || run.resourceType !== parsed.resource.type
    || run.resourceId !== parsed.resource.id
    || bindings.get("outputPrefix")
      !== characterManagedReferenceOutputPrefix(definition, run.id)
    || runInputSelectors.some((selector) =>
      typeof selector !== "string"
      || !selector.startsWith(
        `${WORKFLOW_PACKAGE_RUN_INPUT_NAMESPACE}/${run.id}/`,
      ))
  ) {
    throw contractError(
      definition,
      "invalid-payload",
      `${subject(definition)} indexed Run identity disagrees with its immutable payload.`,
    );
  }
}

export function createCharacterManagedReferenceWorkflowPackagePayload<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: {
    readonly runId: string;
    readonly candidate: CharacterManagedReferenceCandidate<TDefinition>;
    readonly acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>;
    readonly referenceImageSelector: string;
    readonly rearViewImageSelector?: string;
    readonly wardrobeImageSelector?: string;
  },
): WorkflowPackageJobPayload {
  const source = sourceSnapshot(definition, {
    candidate: input.candidate,
    acceptance: input.acceptance,
  });
  const authorization = characterManagedReferenceRunAuthorizationProof(
    definition,
    source.candidate,
    source.acceptance,
  );
  const expectedPackage = characterManagedReferencePackage(definition);
  const bindings: WorkflowPackageBinding[] = [
    { slotId: "referenceImage", value: input.referenceImageSelector },
    ...(definition.supportingSourceRules ?? []).map((rule) => {
      const slotId = characterManagedReferenceSupportingSlotId(rule.role);
      return {
        slotId,
        value: slotId === "rearViewImage"
          ? input.rearViewImageSelector
          : input.wardrobeImageSelector,
      };
    }),
    { slotId: "prompt", value: source.candidate.intent.exactPrompt },
    { slotId: "seed", value: source.candidate.intent.seed },
    ...(definition.canvas
      ? [
        { slotId: "width", value: definition.canvas.width },
        { slotId: "height", value: definition.canvas.height },
      ]
      : []),
    {
      slotId: "outputPrefix",
      value: characterManagedReferenceOutputPrefix(definition, input.runId),
    },
  ];
  return assertCharacterManagedReferenceWorkflowPackagePayload(definition, {
    contractVersion: WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION,
    evidenceEpoch: definition.evidenceEpoch,
    resource: {
      type: definition.resourceType,
      id: source.candidate.characterId,
      sourceSnapshot: source,
      sourceSha256: characterManagedReferenceWorkflowPackageSourceSha256(
        definition,
        source,
      ),
    },
    intent: {
      candidateId: authorization.candidateId,
      candidateSha256: authorization.candidateSha256,
      acceptanceId: authorization.acceptanceId,
      acceptanceSha256: authorization.acceptanceSha256,
      recipeQualification: "candidate",
      runDiscipline: "experiment",
    },
    recipe: {
      id: definition.recipe.id,
      version: definition.recipe.version,
    },
    package: {
      artifactId: expectedPackage.packageId,
      expectedRevisionId: expectedPackage.packageRevision,
    },
    bindings,
    engine: expectedPackage.jobEngine,
    output: {
      role: definition.artifacts.output.role,
      mediaKind: definition.artifacts.output.mediaKind,
      cardinality: definition.artifacts.output.cardinality,
    },
    modelManifest: expectedPackage.modelManifest,
  });
}

export function characterManagedReferenceWorkflowPackageSource<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  payload: WorkflowPackageJobPayload,
): CharacterManagedReferenceWorkflowPackageSourceSnapshot<TDefinition> {
  return sourceSnapshot(
    definition,
    assertCharacterManagedReferenceWorkflowPackagePayload(definition, payload)
      .resource.sourceSnapshot,
  );
}
