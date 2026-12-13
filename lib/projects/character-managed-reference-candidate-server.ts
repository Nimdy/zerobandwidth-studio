import "server-only";

import { randomSeed } from "@/lib/utils";
import { workflowPackagesHostRefusal } from "@/lib/system/hardware/workflow-hosts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";

import {
  characterManagedReferencePackage,
  type CharacterManagedReferencePackage,
} from "@/lib/comfy/character-managed-reference-package";
import { readWorkflowCatalogSource } from "@/lib/comfy/workflow-catalog";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import type { WorkflowCatalogSource } from "@/lib/comfy/workflow-catalog-types";
import {
  type AcceptCharacterHeadshotCandidateResponse,
  type AcceptCharacterManagedReferenceCandidateResponse,
  type CharacterHeadshotAcceptanceProof,
  type CharacterHeadshotCandidate,
  type CharacterHeadshotCandidateAcceptance,
  type CharacterHeadshotProjection,
  type CharacterManagedReferenceAcceptanceProof,
  type CharacterManagedReferenceCandidate,
  type CharacterManagedReferenceCandidateAcceptance,
  type CharacterManagedReferenceOperationalStatus,
  type CharacterManagedReferenceProjection,
  type CharacterManagedReferenceRunSummary,
  type CharacterManagedReferenceSupportingArtifact,
  type CharacterManagedReferenceTargetSlotSnapshot,
  type IssueCharacterHeadshotCandidateResponse,
  type IssueCharacterManagedReferenceCandidateResponse,
  type CharacterManagedReferenceRunStatus,
  type CharacterManagedReferenceCandidateIssueRequest,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  characterManagedReferenceProofMatchesCandidate,
  characterManagedReferenceSourceSnapshotSha256,
  characterManagedReferenceTargetSlotSnapshotSha256,
  createCharacterManagedReferenceCandidate,
  createCharacterManagedReferenceCandidateAcceptance,
  type CharacterManagedReferencePackageEvidence,
  type CreateCharacterManagedReferenceAcceptanceInput,
  type CreateCharacterManagedReferenceCandidateInput,
} from "@/lib/projects/character-managed-reference-candidate-record";
import {
  CharacterManagedReferenceCandidateSupersededError,
  characterManagedReferenceCandidateDefinition,
  commitCharacterManagedReferenceAcceptance,
  insertCharacterManagedReferenceCandidate,
  latestCharacterManagedReferenceCandidate,
  readCharacterManagedReferenceAcceptance,
  readCharacterManagedReferenceCandidate,
  type CommitCharacterManagedReferenceAcceptanceResult,
  latestRetiredCharacterManagedReferenceCandidate,
} from "@/lib/projects/character-managed-reference-candidate-store";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS,
  characterManagedReferenceEngine,
  characterManagedReferenceEngineOn,
  characterManagedReferenceRecipeForIdentity,
  characterManagedReferenceAllowedSourceLabel,
  characterManagedReferenceRecipeIsLive,
  characterManagedReferenceSourceIsAllowed,
  characterManagedReferenceSubject,
  characterManagedReferenceTargetLabel,
  type CharacterManagedReferenceRecipe,
  characterManagedReferenceRecipeIsCatalogued,
  composeCharacterManagedReferencePrompt,
} from "@/lib/projects/character-managed-reference-recipe";
import { resolveCharacterManagedReferenceImageOne } from "@/lib/projects/character-source";
import {
  characterManagedReferenceWordsEditable,
  characterManagedReferenceWordsEvidence,
  characterManagedReferenceWordsProblem,
} from "@/lib/projects/character-managed-reference-words";
import { sha256Hex } from "@/lib/comfy/template-parity";
import {
  assertCharacterManagedReferenceWorkflowPackagePayload,
  assertCharacterManagedReferenceWorkflowPackageRunIdentity,
  characterManagedReferenceWorkflowPackageSource,
} from "@/lib/projects/character-managed-reference-workflow-package-contract";
import { getCharacter } from "@/lib/projects/character-store";
import {
  identifyLocalArtifact,
  type LocalArtifactIdentity,
} from "@/lib/projects/local-artifact-identity";
import {
  isValidCharacterSourceArtifact,
  sameComfyRef,
} from "@/lib/projects/character-source";
import type {
  Character,
  CharacterSourceArtifact,
  ComfyRef,
} from "@/lib/projects/types";
import { badRef } from "@/lib/projects/validate";
import {
  readWorkflowPackageJobsForLibraryResource,
  type WorkflowPackageJobReadProjection,
} from "@/lib/projects/workflow-package-job-read-store";

export type CharacterManagedReferenceCandidateServiceErrorCode =
  | "not-found"
  | "ineligible-source"
  | "source-drift"
  | "target-drift"
  | "candidate-conflict"
  | "catalog-unavailable"
  | "evidence-unavailable"
  | "invalid-request";

export class CharacterManagedReferenceCandidateServiceError extends Error {
  readonly code: CharacterManagedReferenceCandidateServiceErrorCode;
  readonly status: number;
  readonly targetView: CharacterManagedReferenceRecipe["targetView"];

  constructor(input: {
    definition: CharacterManagedReferenceRecipe;
    code: CharacterManagedReferenceCandidateServiceErrorCode;
    status: number;
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterManagedReferenceCandidateServiceError";
    this.code = input.code;
    this.status = input.status;
    this.targetView = input.definition.targetView;
  }
}

export interface CharacterManagedReferenceRunProjection {
  readonly run: CharacterManagedReferenceRunSummary | null;
  readonly error: string | null;
}

export interface CharacterManagedReferenceProjectionDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  getCharacter: typeof getCharacter;
  identifyArtifact: typeof identifyLocalArtifact;
  latestCandidate(
    characterId: string,
  ): CharacterManagedReferenceCandidate<TDefinition> | null;
  /** The newest candidate under a retired version of this Recipe, if any (read-only). */
  latestRetiredCandidate?(
    characterId: string,
  ): ReturnType<typeof latestRetiredCharacterManagedReferenceCandidate> | null;
  /** The ledger's jobs for this resource, for the retired candidate's Run and render. */
  readResourceJobs?(characterId: string): WorkflowPackageJobReadProjection;
  readAcceptance(
    candidateId: string,
  ): CharacterManagedReferenceCandidateAcceptance<TDefinition> | null;
  projectRun?(input: {
    readonly characterId: string;
    readonly candidate: CharacterManagedReferenceCandidate<TDefinition> | null;
    readonly acceptance:
      CharacterManagedReferenceCandidateAcceptance<TDefinition> | null;
  }): CharacterManagedReferenceRunProjection;
  /** A candidate by id under the version that issued it, for the adopted view's words (read-only). */
  readCandidateUnderOwnVersion?(
    candidateId: string,
  ): CharacterManagedReferenceCandidate<CharacterManagedReferenceRecipe> | null;
}

export interface CharacterManagedReferenceIssueDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> extends CharacterManagedReferenceProjectionDependencies<TDefinition> {
  /** The fresh seed for an "another" request; random in production, fixed in tests. */
  issueSeed(): number;
  readPackage: typeof readWorkflowCatalogSource;
  createCandidate(
    input: CreateCharacterManagedReferenceCandidateInput,
  ): CharacterManagedReferenceCandidate<TDefinition>;
  insertCandidate(
    candidate: CharacterManagedReferenceCandidate<TDefinition>,
  ): CharacterManagedReferenceCandidate<TDefinition>;
}

export interface CharacterManagedReferenceAcceptDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
> extends CharacterManagedReferenceProjectionDependencies<TDefinition> {
  readCandidate(
    candidateId: string,
  ): CharacterManagedReferenceCandidate<TDefinition> | null;
  createAcceptance(
    input: CreateCharacterManagedReferenceAcceptanceInput<TDefinition>,
  ): CharacterManagedReferenceCandidateAcceptance<TDefinition>;
  commitAcceptance(
    acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>,
  ): CommitCharacterManagedReferenceAcceptanceResult<TDefinition>;
  isSupersededError(error: unknown): boolean;
}

interface ObservedCharacterManagedReferenceSource<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly character: Character;
  readonly sourceArtifact: CharacterSourceArtifact;
  readonly supportingArtifacts: readonly CharacterManagedReferenceSupportingArtifact[];
  readonly targetSlot: CharacterManagedReferenceTargetSlotSnapshot;
  readonly definition: TDefinition;
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  // Live on some machine (the 5090's Qwen set or the Spark's klein set,
  // 2026-09-28); whether THIS machine may run it is the host gate's question,
  // asked below at issue and acceptance before anything is written.
  if (!characterManagedReferenceRecipeIsLive(definition)) {
    throw new CharacterManagedReferenceCandidateServiceError({
      definition: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      code: "evidence-unavailable",
      status: 500,
      message:
        "Managed Character reference preparation requires an exact closed-registry Recipe definition.",
    });
  }
  return definition;
}

/**
 * A READ may run under a retired version from the closed catalog (2026-09-05):
 * the worker's claim of a Run admitted before a registry bump projects its
 * candidate under the version that issued it. Issue and accept stay live-only.
 */
function cataloguedDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  if (!characterManagedReferenceRecipeIsCatalogued(definition)) {
    throw new CharacterManagedReferenceCandidateServiceError({
      definition: CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      code: "evidence-unavailable",
      status: 500,
      message:
        "Managed Character reference projection requires a Recipe definition from the closed catalog.",
    });
  }
  return definition;
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function targetLabel(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceTargetLabel(definition);
}

function serviceError(
  definition: CharacterManagedReferenceRecipe,
  input: Omit<
    ConstructorParameters<typeof CharacterManagedReferenceCandidateServiceError>[0],
    "definition"
  >,
): CharacterManagedReferenceCandidateServiceError {
  return new CharacterManagedReferenceCandidateServiceError({
    definition,
    ...input,
  });
}

function defaultProjectionDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
): CharacterManagedReferenceProjectionDependencies<TDefinition> {
  return {
    getCharacter,
    identifyArtifact: identifyLocalArtifact,
    latestCandidate: (characterId) =>
      latestCharacterManagedReferenceCandidate(definition, characterId),
    latestRetiredCandidate: (characterId) =>
      latestRetiredCharacterManagedReferenceCandidate(definition, characterId),
    readResourceJobs: (characterId) =>
      readWorkflowPackageJobsForLibraryResource({
        resourceType: definition.resourceType,
        resourceId: characterId,
      }),
    readAcceptance: (candidateId) =>
      readCharacterManagedReferenceAcceptance(definition, candidateId),
    projectRun: ({ characterId, candidate, acceptance }) =>
      currentRunProjection(
        definition,
        characterId,
        candidate,
        acceptance,
        readWorkflowPackageJobsForLibraryResource({
          resourceType: definition.resourceType,
          resourceId: characterId,
        }),
      ),
    readCandidateUnderOwnVersion: (candidateId) => {
      const own = characterManagedReferenceCandidateDefinition(definition, candidateId);
      return own ? readCharacterManagedReferenceCandidate(own, candidateId) : null;
    },
  };
}

/*
 * THE WORDS A PRODUCER IS SHOWN BEFORE GENERATE (2026-09-28). The default is
 * composed exactly as issue composes it, from the record's description, so
 * the text on screen is the text a recipe-authored candidate would bind; and
 * the view the character holds now says whose words drew it. A read failure
 * here says nothing rather than failing the projection: this is display.
 */
function wordsProjection<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  character: Character,
  dependencies: CharacterManagedReferenceProjectionDependencies<TDefinition>,
): NonNullable<CharacterManagedReferenceProjection<TDefinition>["words"]> {
  const exactPrompt = composeCharacterManagedReferencePrompt(definition, character.description ?? null);
  let adopted: NonNullable<CharacterManagedReferenceProjection<TDefinition>["words"]>["adopted"] = null;
  const candidateId = character.viewProvenance?.[definition.targetView]?.candidateId;
  if (candidateId) {
    try {
      const candidate = dependencies.readCandidateUnderOwnVersion?.(candidateId) ?? null;
      const evidence = candidate ? characterManagedReferenceWordsEvidence(candidate) : null;
      adopted = evidence ? Object.freeze({ ...evidence, candidateId }) : null;
    } catch {
      adopted = null;
    }
  }
  return Object.freeze({
    recipeDefault: Object.freeze({ exactPrompt, exactPromptSha256: sha256Hex(exactPrompt) }),
    adopted,
  });
}

function projectionDependencies<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  overrides: Partial<CharacterManagedReferenceProjectionDependencies<TDefinition>>,
): CharacterManagedReferenceProjectionDependencies<TDefinition> {
  return { ...defaultProjectionDependencies(definition), ...overrides };
}

function issueDependencies<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  overrides: Partial<CharacterManagedReferenceIssueDependencies<TDefinition>>,
): CharacterManagedReferenceIssueDependencies<TDefinition> {
  return {
    ...defaultProjectionDependencies(definition),
    readPackage: readWorkflowCatalogSource,
    issueSeed: randomSeed,
    createCandidate: (input) =>
      createCharacterManagedReferenceCandidate(definition, input),
    insertCandidate: (candidate) =>
      insertCharacterManagedReferenceCandidate(definition, candidate),
    ...overrides,
  };
}

function acceptDependencies<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  overrides: Partial<CharacterManagedReferenceAcceptDependencies<TDefinition>>,
): CharacterManagedReferenceAcceptDependencies<TDefinition> {
  return {
    ...defaultProjectionDependencies(definition),
    readCandidate: (candidateId) =>
      readCharacterManagedReferenceCandidate(definition, candidateId),
    createAcceptance: (input) =>
      createCharacterManagedReferenceCandidateAcceptance(definition, input),
    commitAcceptance: (acceptance) =>
      commitCharacterManagedReferenceAcceptance(definition, acceptance),
    isSupersededError: (error) =>
      error instanceof CharacterManagedReferenceCandidateSupersededError,
    ...overrides,
  };
}

/** The model a definition draws with, in the studio's words ("Qwen-Image-Edit", "FLUX.2 klein"). */
function engineLabel(definition: CharacterManagedReferenceRecipe): string {
  return CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS[characterManagedReferenceEngine(definition)];
}

/**
 * WHY THIS MACHINE CANNOT RUN A DEFINITION'S PACKAGE, or null when it can
 * (2026-09-28). One sentence for the projection, the issue, the acceptance and
 * the admission: the host declaration's own reason, then, when this machine
 * draws managed views with the other engine, which one. Since the klein set
 * the Spark resolves klein and the 5090 Qwen, so a producer reaches this only
 * through a definition from the other machine's lane.
 */
export function characterManagedReferenceHostRefusal(
  definition: CharacterManagedReferenceRecipe,
  expected: CharacterManagedReferencePackage = characterManagedReferencePackage(definition),
  hardwareProfileId: string | null | undefined = currentRuntimePolicy().id,
): string | null {
  const refusal = workflowPackagesHostRefusal(
    `Managed ${subject(definition)} views drawn with ${engineLabel(definition)}`,
    [expected.packageId],
    hardwareProfileId,
  );
  if (!refusal) return null;
  const here = characterManagedReferenceEngineOn(hardwareProfileId);
  return here === expected.engine
    ? refusal
    : `${refusal} This machine draws managed character views with ${CHARACTER_MANAGED_REFERENCE_ENGINE_LABELS[here]}.`;
}

function currentPackageManifest(
  definition: CharacterManagedReferenceRecipe,
): { operationalStatus: CharacterManagedReferenceOperationalStatus } {
  const expected = characterManagedReferencePackage(definition);
  const entry = WORKFLOW_CATALOG_MANIFEST.find(
    (candidate) => candidate.id === expected.packageId,
  );
  if (
    !entry
    || entry.expectedRawSha256 !== expected.rawSourceSha256
    || entry.modelManifest?.manifestSha256
      !== expected.modelManifestSha256
  ) {
    throw serviceError(definition, {
      code: "catalog-unavailable",
      status: 503,
      message: `The exact ${engineLabel(definition)} ${subject(definition)} package is not registered correctly.`,
    });
  }
  return { operationalStatus: entry.operationalStatus };
}

function executionProjection<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): CharacterManagedReferenceProjection<TDefinition>["execution"] {
  const { operationalStatus } = currentPackageManifest(definition);
  const expected = characterManagedReferencePackage(definition);
  /*
   * "AVAILABLE" HAS TO MEAN "THIS MACHINE CAN RUN IT", NOT "THE BYTES ARE PINNED".
   *
   * `operationalStatus: "sovereign"` attests pinned bytes, resolvable slots and a
   * matched model manifest. It says nothing about WHICH MACHINE, and this lane
   * draws every managed character view with Qwen -- which the owner scoped off the
   * DGX Spark on 2026-09-23.
   *
   * So on the Spark this returned `available: true` with the reason "The exact
   * guarded Run lane is executable", the workbench enabled its primary button, the
   * button read "Generating with Qwen", and the Run was admitted, staged and
   * queued before dying at the worker's host door. Measured live against
   * :3001 the same day, on all four views. The Director's turnaround button did it
   * four times per character, unattended.
   *
   * This is §8bv's third hole in a different lane: a guard that answers a
   * CONDITION is silent on every axis nobody enumerated. The sibling look lane
   * already asks (`character-look-workflow-package-server.ts`); this one did not.
   *
   * Since 2026-09-28 the Spark has its own klein set and resolves it, so there
   * this answers `available: true` for klein; the question stays, for a
   * definition from the other machine's lane.
   */
  const hostRefusal = characterManagedReferenceHostRefusal(definition, expected);
  const available = operationalStatus === "sovereign" && !hostRefusal;
  const reason = hostRefusal
    ? hostRefusal
    : available
    ? (expected.engine === "qwen-image-edit"
      // The 5090's sentence, byte for byte.
      ? "The exact guarded Run lane is executable; Recipe quality remains candidate/unqualified until output review."
      : `Drawn on this machine by ${engineLabel(definition)}. The view is the model's guess at an angle your picture does not show: a candidate for your review, never a fact about the character.`)
    : `The exact ${engineLabel(definition)} package is ${operationalStatus} and cannot compile for execution.`;
  return Object.freeze({
    available,
    packageId: expected.packageId,
    packageRevision: expected.packageRevision,
    modelManifestSha256: expected.modelManifestSha256,
    exactPromptSha256: definition.exactPromptSha256,
    operationalStatus,
    reason,
  });
}

function declaredWorkflowRecipe(
  value: unknown,
): { readonly id: string; readonly version: string } | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  const recipe = (value as Record<string, unknown>).recipe;
  if (recipe === null || typeof recipe !== "object" || Array.isArray(recipe)) {
    return null;
  }
  const { id, version } = recipe as Record<string, unknown>;
  return typeof id === "string" && typeof version === "string"
    ? { id, version }
    : null;
}

/** The candidate's own catalogued version (a promoted retired result), else the definition handed in. */
function candidateOwnDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  candidate: { readonly recipe: { readonly id: string; readonly version: string } } | null,
): CharacterManagedReferenceRecipe {
  if (!candidate) return definition;
  const own = characterManagedReferenceRecipeForIdentity(candidate.recipe);
  return own && own.targetView === definition.targetView ? own : definition;
}

function currentRunProjection<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
  candidate: CharacterManagedReferenceCandidate<TDefinition> | null,
  acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition> | null,
  reads: WorkflowPackageJobReadProjection,
): CharacterManagedReferenceRunProjection {
  if (reads.error) return { run: null, error: reads.error };
  const job = reads.active ?? reads.latest;
  if (!job) return { run: null, error: null };
  // The candidate's own version: a promoted retired result's Run is read under
  // the version that admitted it, never the live one (2026-09-05).
  const own = candidateOwnDefinition(definition, candidate);
  try {
    if (
      job.kind !== "workflow-package"
      || job.resourceType !== definition.resourceType
      || job.resourceId !== characterId
    ) {
      throw new Error(
        `The latest ${subject(definition)} Run has inconsistent indexed resource identity.`,
      );
    }
    const declaredRecipe = declaredWorkflowRecipe(job.payload);
    if (
      declaredRecipe
      && (
        declaredRecipe.id !== own.recipe.id
        || declaredRecipe.version !== own.recipe.version
      )
    ) {
      return reads.active?.id === job.id
        ? {
            run: null,
            error:
              `An active ${subject(definition)} Run belongs to superseded Recipe ${declaredRecipe.id}@${declaredRecipe.version}.`,
          }
        : { run: null, error: null };
    }
    const payload = assertCharacterManagedReferenceWorkflowPackagePayload(
      own,
      job.payload,
    );
    assertCharacterManagedReferenceWorkflowPackageRunIdentity(
      own,
      payload,
      {
        id: job.id,
        projectId: job.projectId,
        shotId: job.shotId,
        stage: job.stage,
        resourceType: job.resourceType,
        resourceId: job.resourceId,
      },
    );
    const source = characterManagedReferenceWorkflowPackageSource(
      own,
      payload,
    );
    if (
      !candidate
      || !acceptance
      || source.candidate.id !== candidate.id
      || source.candidate.candidateSha256 !== candidate.candidateSha256
      || source.acceptance.id !== acceptance.id
      || source.acceptance.acceptanceSha256 !== acceptance.acceptanceSha256
    ) {
      return reads.active?.id === job.id
        ? {
            run: null,
            error:
              `An active ${subject(definition)} Run belongs to superseded candidate evidence.`,
          }
        : { run: null, error: null };
    }
    return {
      run: Object.freeze({
        id: job.id,
        status: job.status,
        candidateId: source.candidate.id,
        acceptanceId: source.acceptance.id,
        error: job.lastError,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        receiptPath: `/runs/${encodeURIComponent(job.id)}`,
      }),
      error: null,
    };
  } catch (error) {
    return {
      run: null,
      error: error instanceof Error
        ? error.message
        : `The latest ${subject(definition)} Run evidence is invalid.`,
    };
  }
}

function validDurableRef(ref: ComfyRef | null | undefined): ref is ComfyRef {
  return !!ref
    && !badRef(ref)
    && (ref.type === "input" || ref.type === "output")
    && typeof ref.subfolder === "string";
}

function identityMatches(
  identity: LocalArtifactIdentity,
  artifact: Pick<CharacterSourceArtifact, "artifactSha256" | "byteLength">,
): boolean {
  return identity.sha256 === artifact.artifactSha256
    && identity.byteLength === artifact.byteLength;
}

function sameSourceArtifact<TDefinition extends CharacterManagedReferenceRecipe>(
  _definition: TDefinition,
  left: CharacterSourceArtifact | null | undefined,
  right: CharacterSourceArtifact | null | undefined,
): boolean {
  if (!left || !right) return false;
  return left.artifactId === right.artifactId
    && left.artifactSha256 === right.artifactSha256
    && left.byteLength === right.byteLength
    && left.provenance === right.provenance
    && left.selectedAt === right.selectedAt
    && left.selectedFrom.kind === right.selectedFrom.kind
    && left.selectedFrom.view === right.selectedFrom.view
    && sameComfyRef(left.ref, right.ref);
}

/**
 * Image 1 for one observation of the record: the shared resolver, with the
 * uploaded Full Body a klein turn binds hashed through the same identifier
 * that hashes every other artifact here. Unreadable upload bytes are drift,
 * said in the artist's words, not a 500.
 */
async function imageOneFor(
  definition: CharacterManagedReferenceRecipe,
  character: Character,
  dependencies: Pick<CharacterManagedReferenceProjectionDependencies<CharacterManagedReferenceRecipe>, "identifyArtifact">,
): Promise<CharacterSourceArtifact | null | undefined> {
  try {
    return await resolveCharacterManagedReferenceImageOne(
      definition,
      character,
      (ref) => dependencies.identifyArtifact(ref),
    );
  } catch (error) {
    throw serviceError(definition, {
      code: "source-drift",
      status: 409,
      message: "The uploaded Front Full-Body picture is missing or unreadable.",
      cause: error,
    });
  }
}

async function observeCharacterManagedReferenceSource<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
  dependencies: Pick<
    CharacterManagedReferenceProjectionDependencies<TDefinition>,
    "getCharacter" | "identifyArtifact"
  >,
): Promise<ObservedCharacterManagedReferenceSource<TDefinition>> {
  const target = definition.targetView;
  const label = targetLabel(definition);
  const sourceLabel = characterManagedReferenceAllowedSourceLabel(definition);
  const first = await dependencies.getCharacter(characterId);
  if (!first) {
    throw serviceError(definition, {
      code: "not-found",
      status: 404,
      message: "Character not found.",
    });
  }
  // Image 1 is resolved, never read raw: a turn binds the reviewed Full Body
  // when the record carries one, every other Recipe the selected source. A
  // klein turn also binds the artist's uploaded Full Body, hashed here
  // (2026-09-28).
  const source = await imageOneFor(definition, first, dependencies);
  if (!isValidCharacterSourceArtifact(source)) {
    throw serviceError(definition, {
      code: "ineligible-source",
      status: 409,
      message:
        `Select and hash a ${sourceLabel} Source Artifact before preparing a ${label} candidate.`,
    });
  }
  if (!characterManagedReferenceSourceIsAllowed(
    definition,
    source.selectedFrom.view,
  )) {
    throw serviceError(definition, {
      code: "ineligible-source",
      status: 409,
      message: definition.sourceRule.fullBodyAuthority === "reviewed-or-upload"
        /*
         * The klein turn's refusal (2026-09-28). Measured on the Spark: from a
         * headshot klein invents the body, human legs and feet on a being of
         * light and a Janus back (§8e, §8cg); from the artist's own full-body
         * picture it turns what is there. So say what to do, not which rule.
         */
        ? `On this machine the ${label} is drawn by ${engineLabel(definition)}, which turns a full-body picture of the character; from a headshot it would invent the body. Upload a Front Full-Body picture first.`
        : `The ${label} Recipe requires a selected ${sourceLabel} Source Artifact; another managed view cannot be substituted.`,
    });
  }
  if (first.pending?.some((pending) => pending.view === target)) {
    throw serviceError(definition, {
      code: "target-drift",
      status: 409,
      message:
        `The ${label} inventory slot has a pending legacy render and cannot be snapshotted yet.`,
    });
  }
  if (first.pending?.some((pending) => pending.view === source.selectedFrom.view)) {
    // The view Image 1 comes from is about to be replaced by a render in
    // flight; a candidate bound to its current bytes would be stale on landing.
    throw serviceError(definition, {
      code: "source-drift",
      status: 409,
      message:
        `The ${source.selectedFrom.view} view this ${label} candidate would bind as Image 1 has a pending render and cannot be snapshotted yet.`,
    });
  }

  let sourceIdentity: LocalArtifactIdentity;
  try {
    sourceIdentity = await dependencies.identifyArtifact(source.ref);
  } catch (error) {
    throw serviceError(definition, {
      code: "source-drift",
      status: 409,
      message: `The selected ${sourceLabel} Source Artifact is missing or unreadable.`,
      cause: error,
    });
  }
  if (!identityMatches(sourceIdentity, source)) {
    throw serviceError(definition, {
      code: "source-drift",
      status: 409,
      message:
        `The selected ${sourceLabel} Source Artifact bytes no longer match its recorded identity.`,
    });
  }

  const supportingRules = definition.supportingSourceRules ?? [];
  const firstSupporting = await Promise.all(supportingRules.map(async (rule) => {
    const ref = first.views?.[rule.managedView] ?? null;
    if (!validDurableRef(ref)) {
      throw serviceError(definition, {
        code: "ineligible-source",
        status: 409,
        message:
          `${label} requires a managed ${rule.managedView === "back" ? "Back" : rule.managedView} reference as exact ${rule.purpose.replaceAll("-", " ")} evidence.`,
      });
    }
    if (first.pending?.some((pending) => pending.view === rule.managedView)) {
      throw serviceError(definition, {
        code: "source-drift",
        status: 409,
        message:
          `The managed ${rule.managedView} supporting reference still has a pending render and cannot be snapshotted.`,
      });
    }
    const identity = await dependencies.identifyArtifact(ref).catch((error) => {
      throw serviceError(definition, {
        code: "source-drift",
        status: 409,
        message:
          `The managed ${rule.managedView} supporting reference is missing or unreadable.`,
        cause: error,
      });
    });
    return { rule, ref, identity };
  }));

  const firstTarget = first.views?.[target] ?? null;
  let firstTargetIdentity: LocalArtifactIdentity | null = null;
  if (firstTarget !== null) {
    if (!validDurableRef(firstTarget)) {
      throw serviceError(definition, {
        code: "target-drift",
        status: 409,
        message: `The current ${label} inventory reference is invalid.`,
      });
    }
    try {
      firstTargetIdentity = await dependencies.identifyArtifact(firstTarget);
    } catch (error) {
      throw serviceError(definition, {
        code: "target-drift",
        status: 409,
        message: `The current ${label} inventory bytes are missing or unreadable.`,
        cause: error,
      });
    }
  }

  const second = await dependencies.getCharacter(characterId);
  const secondSource = second ? await imageOneFor(definition, second, dependencies) : undefined;
  const secondTarget = second?.views?.[target] ?? null;
  const supportingChanged = firstSupporting.some(({ rule, ref }) => {
    const secondRef = second?.views?.[rule.managedView] ?? null;
    return !validDurableRef(secondRef) || !sameComfyRef(ref, secondRef);
  });
  if (
    !second
    || second.updatedAt !== first.updatedAt
    || !isValidCharacterSourceArtifact(secondSource)
    || !characterManagedReferenceSourceIsAllowed(
      definition,
      secondSource.selectedFrom.view,
    )
    || !sameSourceArtifact(definition, source, secondSource)
    || ((firstTarget === null) !== (secondTarget === null))
    || (firstTarget !== null && !sameComfyRef(firstTarget, secondTarget))
    || supportingChanged
    || supportingRules.some((rule) =>
      second.pending?.some((pending) => pending.view === rule.managedView))
    || second.pending?.some((pending) => pending.view === target)
    || second.pending?.some((pending) => pending.view === secondSource.selectedFrom.view)
  ) {
    throw serviceError(definition, {
      code: "source-drift",
      status: 409,
      message:
        `The Character Source or ${label} inventory changed while evidence was being prepared.`,
    });
  }
  const secondSourceIdentity = await dependencies.identifyArtifact(secondSource.ref)
    .catch((error) => {
      throw serviceError(definition, {
        code: "source-drift",
        status: 409,
        message:
          `The selected ${sourceLabel} Source Artifact changed during evidence preparation.`,
        cause: error,
      });
    });
  if (
    !identityMatches(secondSourceIdentity, secondSource)
    || secondSourceIdentity.sha256 !== sourceIdentity.sha256
    || secondSourceIdentity.byteLength !== sourceIdentity.byteLength
  ) {
    throw serviceError(definition, {
      code: "source-drift",
      status: 409,
      message:
        `The selected ${sourceLabel} Source Artifact changed during evidence preparation.`,
    });
  }

  const supportingArtifacts = Object.freeze(await Promise.all(
    firstSupporting.map(async ({ rule, ref, identity }) => {
      const secondRef = second.views?.[rule.managedView] ?? null;
      if (!validDurableRef(secondRef)) {
        throw serviceError(definition, {
          code: "source-drift",
          status: 409,
          message: `The managed ${rule.managedView} supporting reference changed during evidence preparation.`,
        });
      }
      const secondIdentity = await dependencies.identifyArtifact(secondRef)
        .catch((error) => {
          throw serviceError(definition, {
            code: "source-drift",
            status: 409,
            message: `The managed ${rule.managedView} supporting bytes changed during evidence preparation.`,
            cause: error,
          });
        });
      if (
        secondIdentity.sha256 !== identity.sha256
        || secondIdentity.byteLength !== identity.byteLength
      ) {
        throw serviceError(definition, {
          code: "source-drift",
          status: 409,
          message: `The managed ${rule.managedView} supporting bytes changed during evidence preparation.`,
        });
      }
      return Object.freeze({
        role: rule.role,
        managedView: rule.managedView,
        purpose: rule.purpose,
        ref: Object.freeze({ ...ref }),
        artifactId: `sha256:${identity.sha256}` as const,
        artifactSha256: identity.sha256,
        byteLength: identity.byteLength,
      });
    }),
  ));

  let targetSlot: CharacterManagedReferenceTargetSlotSnapshot;
  if (secondTarget === null) {
    targetSlot = Object.freeze({ state: "empty" });
  } else {
    const secondTargetIdentity = await dependencies.identifyArtifact(secondTarget)
      .catch((error) => {
        throw serviceError(definition, {
          code: "target-drift",
          status: 409,
          message: `The ${label} inventory bytes changed during evidence preparation.`,
          cause: error,
        });
      });
    if (
      !firstTargetIdentity
      || secondTargetIdentity.sha256 !== firstTargetIdentity.sha256
      || secondTargetIdentity.byteLength !== firstTargetIdentity.byteLength
    ) {
      throw serviceError(definition, {
        code: "target-drift",
        status: 409,
        message: `The ${label} inventory bytes changed during evidence preparation.`,
      });
    }
    targetSlot = Object.freeze({
      state: "present",
      ref: Object.freeze({ ...secondTarget }),
      artifactId: `sha256:${secondTargetIdentity.sha256}`,
      artifactSha256: secondTargetIdentity.sha256,
      byteLength: secondTargetIdentity.byteLength,
    });
  }
  return Object.freeze({
    character: second,
    sourceArtifact: secondSource,
    supportingArtifacts,
    targetSlot,
    definition,
  });
}

function valueAtPath(root: unknown, path: readonly (string | number)[]): unknown {
  let current = root;
  for (const part of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string | number, unknown>)[part];
  }
  return current;
}

function packageEvidenceFromCatalog(
  definition: CharacterManagedReferenceRecipe,
  source: WorkflowCatalogSource,
): CharacterManagedReferencePackageEvidence {
  const manifest = source.manifest;
  const expected = characterManagedReferencePackage(definition);
  const prompt = valueAtPath(source.parsed, expected.slotPaths.prompt);
  if (
    manifest.id !== expected.packageId
    || source.rawSha256 !== expected.rawSourceSha256
    || source.structuralSha256 !== expected.sourceGraphSha256
    || manifest.expectedRawSha256 !== expected.rawSourceSha256
    || source.modelManifest?.manifestSha256
      !== expected.modelManifestSha256
    // The Qwen canvas fork bakes the Recipe's seed and that is evidence; the
    // klein graph is the still lane's, bakes 0 and always has its seed slot
    // bound, so its baked value says nothing about the Recipe (2026-09-28).
    || (expected.templateBakesRecipeSeed
      && valueAtPath(source.parsed, expected.slotPaths.seed) !== definition.seed)
    || !Number.isSafeInteger(valueAtPath(source.parsed, expected.slotPaths.seed))
    || typeof prompt !== "string"
  ) {
    throw serviceError(definition, {
      code: "catalog-unavailable",
      status: 503,
      message:
        `The ${engineLabel(definition)} ${subject(definition)} package no longer matches the exact fixed Recipe evidence.`,
    });
  }
  return Object.freeze({
    artifactId: expected.packageId,
    revisionId: expected.packageRevision,
    rawSourceSha256: expected.rawSourceSha256,
    sourceGraphSha256: expected.sourceGraphSha256,
    modelManifestSha256: expected.modelManifestSha256,
    operationalStatusAtIssue: manifest.operationalStatus,
  });
}

function candidateMatchesObservation<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  candidate: CharacterManagedReferenceCandidate<TDefinition>,
  observed: ObservedCharacterManagedReferenceSource<TDefinition>,
): boolean {
  return candidate.characterId === observed.character.id
    && candidate.targetView === definition.targetView
    && candidate.characterRevision === observed.character.updatedAt
    && candidate.sourceSnapshotSha256
      === characterManagedReferenceSourceSnapshotSha256(
        definition,
        observed.sourceArtifact,
        observed.supportingArtifacts,
      )
    && candidate.targetSlotSnapshotSha256
      === characterManagedReferenceTargetSlotSnapshotSha256(
        definition,
        observed.targetSlot,
      );
}

function acceptanceDriftCode<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  candidate: CharacterManagedReferenceCandidate<TDefinition>,
  observed: ObservedCharacterManagedReferenceSource<TDefinition>,
): "source-drift" | "target-drift" {
  // The legacy Side endpoint reported its combined pre-commit mismatch as
  // source-drift. Preserve that boundary while the new Headshot endpoint can
  // distinguish a target-slot change from source/revision drift.
  if (definition.targetView === "side") return "source-drift";
  const sourceMatches = candidate.characterId === observed.character.id
    && candidate.characterRevision === observed.character.updatedAt
    && candidate.sourceSnapshotSha256
      === characterManagedReferenceSourceSnapshotSha256(
        definition,
        observed.sourceArtifact,
        observed.supportingArtifacts,
      );
  return sourceMatches ? "target-drift" : "source-drift";
}

function stateFor<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
  candidate: CharacterManagedReferenceCandidate<TDefinition> | null,
  acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition> | null,
  observed: ObservedCharacterManagedReferenceSource<TDefinition> | null,
  observationError: string | null,
): Pick<CharacterManagedReferenceProjection<TDefinition>, "state" | "reason"> {
  if (!candidate) {
    return observed
      ? { state: "ready", reason: null }
      : { state: "blocked", reason: observationError };
  }
  if (!observed || !candidateMatchesObservation(definition, candidate, observed)) {
    return {
      state: "stale",
      reason: observationError
        ?? (
          (definition.supportingSourceRules?.length ?? 0) > 0
            ? `The Character Source, managed supporting reference, revision, or ${targetLabel(definition)} inventory no longer matches this preview.`
            : `The Character Source, revision, or ${targetLabel(definition)} inventory no longer matches this preview.`
        ),
    };
  }
  return acceptance
    ? { state: "accepted", reason: null }
    : { state: "candidate", reason: null };
}

function runProjection<TDefinition extends CharacterManagedReferenceRecipe>(
  dependencies: CharacterManagedReferenceProjectionDependencies<TDefinition>,
  characterId: string,
  candidate: CharacterManagedReferenceCandidate<TDefinition> | null,
  acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition> | null,
): CharacterManagedReferenceRunProjection {
  return dependencies.projectRun?.({ characterId, candidate, acceptance })
    ?? { run: null, error: null };
}

/** Read-only evidence projection. It re-hashes bytes but never reconciles state. */
export async function projectCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
  dependencyOverrides: Partial<
    CharacterManagedReferenceProjectionDependencies<TDefinition>
  > = {},
): Promise<CharacterManagedReferenceProjection<TDefinition> | null> {
  cataloguedDefinition(definition);
  const dependencies = projectionDependencies(definition, dependencyOverrides);
  const character = await dependencies.getCharacter(characterId);
  if (!character) return null;
  let candidate = dependencies.latestCandidate(characterId);
  let acceptance = candidate
    ? dependencies.readAcceptance(candidate.id)
    : null;
  const retired = retiredCandidateProjection(definition, dependencies, characterId, candidate);
  /*
   * A FINISHED RESULT UNDER A RETIRED VERSION IS STILL THE ARTIST'S RESULT
   * (2026-09-05). A registry bump used to leave it on the tile as a picture
   * that "cannot be adopted"; three good turns sat that way on the morning of
   * the bump to registry 15. When the newest candidate for this target was
   * issued under a retired version of the same shape and its Run succeeded,
   * it IS the candidate: parsed under its own version from the closed
   * catalog, with its acceptance, so the workbench's review and adoption run
   * on it unchanged (the servers resolve the version by candidate id). Its
   * freshness is judged against the live observation like any other; Discard
   * issues a new candidate under the live version.
   */
  const promotion = promotedRetiredCandidate(definition, dependencies, characterId, retired);
  if (promotion.promoted) {
    candidate = promotion.promoted.candidate;
    acceptance = promotion.promoted.acceptance;
  }
  const retiredWithReason = retired
    ? Object.freeze({
        ...retired,
        reason: promotion.promoted
          ? `Issued under ${definition.recipe.id}@${retired.recipeVersion}, retired since; the live Recipe is version ${definition.recipe.version}. It is the candidate on the table: review and adopt it under its own version, or Discard for a new candidate under the live one.`
          : `Issued under ${definition.recipe.id}@${retired.recipeVersion}, retired since; the live Recipe is version ${definition.recipe.version}. It cannot come onto the table (${promotion.refusal ?? "it is not a finished result"}); Discard draws a new candidate under the live one.`,
      })
    : null;
  let observed: ObservedCharacterManagedReferenceSource<TDefinition> | null = null;
  let observationError: string | null = null;
  try {
    observed = await observeCharacterManagedReferenceSource(
      definition,
      characterId,
      dependencies,
    );
  } catch (error) {
    observationError = error instanceof Error
      ? error.message
      : `${subject(definition)} evidence could not be observed.`;
  }
  const state = stateFor(
    definition,
    candidate,
    acceptance,
    observed,
    observationError,
  );
  const projectedRun = runProjection(
    dependencies,
    characterId,
    candidate,
    acceptance,
  );
  return Object.freeze({
    version: 1,
    characterId,
    targetView: definition.targetView,
    state: state.state,
    reason: state.reason,
    candidate,
    acceptance,
    run: projectedRun.run,
    runProjectionError: projectedRun.error,
    retired: retiredWithReason,
    // Only where the artist's words are taken: the 5090's projection keeps its exact keys.
    ...(characterManagedReferenceWordsEditable(definition)
      ? { words: wordsProjection(definition, character, dependencies) }
      : {}),
    execution: executionProjection(definition),
  });
}

/**
 * The retired candidate the projection may stand on: the newest for this
 * target, issued under a catalogued version of the same shape (single input
 * on both sides), with a succeeded Run and a render, and an acceptance read
 * under its own version. Null otherwise; the retired block still shows it.
 */
function promotedRetiredCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  dependencies: CharacterManagedReferenceProjectionDependencies<TDefinition>,
  characterId: string,
  retired: CharacterManagedReferenceProjection<TDefinition>["retired"],
): {
  promoted: {
    candidate: CharacterManagedReferenceCandidate<TDefinition>;
    acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition>;
  } | null;
  /** Why it stays in the retired block, in the words the block shows. */
  refusal: string | null;
} {
  const refused = (refusal: string) => ({ promoted: null, refusal });
  if (!retired) return { promoted: null, refusal: null };
  if (!retired.run) return refused("it was never run");
  if (retired.run.status !== "succeeded") return refused(`its Run ${retired.run.id.slice(0, 8)} is ${retired.run.status}`);
  if (!retired.outputSha256) return refused("its Run left no render");
  const row = dependencies.latestRetiredCandidate?.(characterId) ?? null;
  if (!row?.candidate || row.candidateId !== retired.candidateId) return refused("its record no longer reads under its own version");
  const own = characterManagedReferenceRecipeForIdentity({
    id: definition.recipe.id,
    version: retired.recipeVersion,
  });
  if (!own || own.targetView !== definition.targetView) return refused("its version is not in the catalog");
  if ((own.supportingSourceRules?.length ?? 0) !== 0 || (definition.supportingSourceRules?.length ?? 0) !== 0) {
    return refused("it was made under a two-input version and the live Recipe takes one input");
  }
  const candidate = row.candidate as unknown as CharacterManagedReferenceCandidate<TDefinition>;
  const acceptance = readCharacterManagedReferenceAcceptance(own, candidate.id) as unknown as
    CharacterManagedReferenceCandidateAcceptance<TDefinition> | null;
  // A finished result is candidate, acceptance, Run and render together; a
  // Run could not have been admitted without the acceptance, so a row without
  // one is a ledger stub, not a result.
  if (!acceptance) return refused("it was never accepted");
  return { promoted: { candidate, acceptance }, refusal: null };
}

/*
 * A candidate issued under a retired version of this Recipe, newer than the
 * live one (or the only one), with its Run and its render when the Run
 * succeeded. Read-only by construction: nothing here parses the payload
 * under the live definition or hands anything to an adopt path. The Run is
 * matched by the candidate id the payload's intent carries.
 */
function retiredCandidateProjection<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  dependencies: CharacterManagedReferenceProjectionDependencies<TDefinition>,
  characterId: string,
  live: CharacterManagedReferenceCandidate<TDefinition> | null,
): CharacterManagedReferenceProjection<TDefinition>["retired"] {
  const retired = dependencies.latestRetiredCandidate?.(characterId) ?? null;
  if (!retired) return null;
  if (live && live.issuedAt >= retired.issuedAt) return null;
  const jobs = dependencies.readResourceJobs?.(characterId);
  const job = jobs && !jobs.error
    ? [jobs.active, jobs.latest].find((entry) => {
      if (!entry || entry.kind !== "workflow-package") return false;
      const intent = record(entry.payload?.intent);
      return intent?.candidateId === retired.candidateId;
    }) ?? null
    : null;
  const output = job ? record(record(job.result)?.workflowPackageOutput) : null;
  const ref = output ? outputRef(output.ref) : null;
  const run: CharacterManagedReferenceRunSummary | null = job
    ? {
        id: job.id,
        status: job.status as CharacterManagedReferenceRunStatus,
        candidateId: retired.candidateId,
        acceptanceId: String(record(job.payload?.intent)?.acceptanceId ?? ""),
        error: job.lastError ?? null,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        startedAt: job.startedAt ?? null,
        finishedAt: job.finishedAt ?? null,
        receiptPath: `/runs/${job.id}`,
      }
    : null;
  return Object.freeze({
    recipeVersion: retired.recipeVersion,
    candidateId: retired.candidateId,
    issuedAt: retired.issuedAt,
    run,
    outputHref: ref && job?.status === "succeeded" ? comfyViewHref(ref) : null,
    outputSha256: ref && job?.status === "succeeded" && typeof output?.sha256 === "string" ? output.sha256 : null,
    reason: `Issued under ${definition.recipe.id}@${retired.recipeVersion}, retired since; the live Recipe is version ${definition.recipe.version}. A finished result is reviewed and adopted under its own version; Discard draws a new candidate under the live one.`,
  });
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function outputRef(value: unknown): ComfyRef | null {
  const candidate = record(value);
  return typeof candidate?.filename === "string" && typeof candidate.subfolder === "string" && typeof candidate.type === "string"
    ? { filename: candidate.filename, subfolder: candidate.subfolder, type: candidate.type as ComfyRef["type"] }
    : null;
}

function comfyViewHref(ref: ComfyRef): string {
  const params = new URLSearchParams({ filename: ref.filename, subfolder: ref.subfolder, type: ref.type });
  return `/api/comfy/view?${params.toString()}`;
}

/**
 * REFUSE BEFORE A RECORD IS WRITTEN (2026-09-28). On the Spark the owner's
 * "Generate the 2 missing" issued Bandwidth's Side candidate 63e5937f and
 * accepted it (5caa7fa2) before the Run was refused by host: an immutable
 * candidate and acceptance for a package that machine will never run. The
 * projection already said `available: false`; issue and acceptance never
 * asked. Now both ask the same host question admission asks, first.
 */
function refuseOffHost(definition: CharacterManagedReferenceRecipe): void {
  const refusal = characterManagedReferenceHostRefusal(definition);
  if (refusal) {
    throw serviceError(definition, {
      code: "catalog-unavailable",
      status: 409,
      message: refusal,
    });
  }
}

/** Issue immutable preview evidence only; no staging, Run, receipt, or mutation. */
export async function issueCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
  dependencyOverrides: Partial<
    CharacterManagedReferenceIssueDependencies<TDefinition>
  > = {},
  request: CharacterManagedReferenceCandidateIssueRequest = {},
): Promise<IssueCharacterManagedReferenceCandidateResponse<TDefinition>> {
  exactDefinition(definition);
  const dependencies = issueDependencies(definition, dependencyOverrides);
  // "another" draws one fresh seed here, once; it is recorded on the candidate
  // and bound as the Run's seed, so the variant replays exactly.
  const seed = request.seed === "another"
    ? dependencies.issueSeed()
    : request.seed;
  if (seed !== undefined && !definition.subjectPrompt) {
    throw serviceError(definition, {
      code: "invalid-request",
      status: 400,
      message: `${subject(definition)} binds its fixed seed; only a composing Recipe takes another.`,
    });
  }
  /*
   * THE ARTIST'S WORDS, AT THE SERVICE AS WELL AS THE ROUTE (2026-09-28). The
   * turnaround calls this service directly and never passes the route's
   * parser, so the lane rule is asked here too: only a definition that takes
   * the artist's words may be handed them, and only words that can be bound.
   */
  if (request.exactPrompt !== undefined) {
    const problem = characterManagedReferenceWordsProblem(request.exactPrompt);
    if (!characterManagedReferenceWordsEditable(definition) || problem) {
      throw serviceError(definition, {
        code: "invalid-request",
        status: 400,
        message: problem
          ? `${subject(definition)} words were not accepted: ${problem}`
          : `${subject(definition)} binds the Recipe's words on this lane; it does not take edited words.`,
      });
    }
  }
  refuseOffHost(definition);
  const observed = await observeCharacterManagedReferenceSource(
    definition,
    characterId,
    dependencies,
  );
  let source: WorkflowCatalogSource;
  try {
    const expected = characterManagedReferencePackage(definition);
    source = await dependencies.readPackage(expected.packageId);
  } catch (error) {
    throw serviceError(definition, {
      code: "catalog-unavailable",
      status: 503,
      message: `The exact ${engineLabel(definition)} ${subject(definition)} package is unavailable: ${
        error instanceof Error ? error.message : "unknown catalog error"
      }`,
      cause: error,
    });
  }
  const candidate = dependencies.createCandidate({
    characterId: observed.character.id,
    characterRevision: observed.character.updatedAt,
    subjectDescription: observed.character.description,
    ...(seed !== undefined ? { seed } : {}),
    ...(request.exactPrompt !== undefined ? { exactPrompt: request.exactPrompt } : {}),
    sourceArtifact: observed.sourceArtifact,
    supportingArtifacts: observed.supportingArtifacts,
    targetSlot: observed.targetSlot,
    packageEvidence: packageEvidenceFromCatalog(definition, source),
  });
  try {
    dependencies.insertCandidate(candidate);
  } catch (error) {
    throw serviceError(definition, {
      code: "evidence-unavailable",
      status: 500,
      message: `The ${subject(definition)} candidate could not be stored immutably.`,
      cause: error,
    });
  }
  const projection = await projectCharacterManagedReferenceCandidate(
    definition,
    characterId,
    dependencies,
  );
  if (!projection) {
    throw serviceError(definition, {
      code: "source-drift",
      status: 409,
      message: "The Character was deleted after candidate evidence was issued.",
    });
  }
  return Object.freeze({ ...projection, outcome: "issued" });
}

/** Append producer input acceptance only; no output review or Human Verdict. */
export async function acceptCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  characterId: string,
  proof: CharacterManagedReferenceAcceptanceProof,
  dependencyOverrides: Partial<
    CharacterManagedReferenceAcceptDependencies<TDefinition>
  > = {},
): Promise<AcceptCharacterManagedReferenceCandidateResponse<TDefinition>> {
  exactDefinition(definition);
  refuseOffHost(definition);
  const dependencies = acceptDependencies(definition, dependencyOverrides);
  const candidate = dependencies.readCandidate(proof.candidateId);
  if (!candidate) {
    throw serviceError(definition, {
      code: "not-found",
      status: 404,
      message: `${subject(definition)} candidate not found.`,
    });
  }
  const latest = dependencies.latestCandidate(characterId);
  if (
    candidate.characterId !== characterId
    || !latest
    || latest.id !== candidate.id
    || !characterManagedReferenceProofMatchesCandidate(
      definition,
      proof,
      candidate,
    )
  ) {
    throw serviceError(definition, {
      code: "candidate-conflict",
      status: 409,
      message:
        `The acceptance proof does not name the latest exact ${subject(definition)} candidate.`,
    });
  }
  const observed = await observeCharacterManagedReferenceSource(
    definition,
    characterId,
    dependencies,
  );
  if (!candidateMatchesObservation(definition, candidate, observed)) {
    throw serviceError(definition, {
      code: acceptanceDriftCode(definition, candidate, observed),
      status: 409,
      message:
        `The Character Source, revision, or ${targetLabel(definition)} inventory changed after preview.`,
    });
  }
  let committed: CommitCharacterManagedReferenceAcceptanceResult<TDefinition>;
  try {
    committed = dependencies.commitAcceptance(
      dependencies.createAcceptance({ candidate, proof }),
    );
  } catch (error) {
    if (dependencies.isSupersededError(error)) {
      throw serviceError(definition, {
        code: "candidate-conflict",
        status: 409,
        message:
          `A newer exact ${subject(definition)} candidate superseded this acceptance.`,
        cause: error,
      });
    }
    throw serviceError(definition, {
      code: "evidence-unavailable",
      status: 500,
      message:
        `The ${subject(definition)} producer acceptance could not be stored immutably.`,
      cause: error,
    });
  }
  let currentObserved: ObservedCharacterManagedReferenceSource<TDefinition>
    | null = null;
  let observationError: string | null = null;
  try {
    currentObserved = await observeCharacterManagedReferenceSource(
      definition,
      characterId,
      dependencies,
    );
  } catch (error) {
    observationError = error instanceof Error
      ? error.message
      : `${subject(definition)} evidence could not be observed after acceptance.`;
  }
  const state = stateFor(
    definition,
    candidate,
    committed.acceptance,
    currentObserved,
    observationError,
  );
  const projectedRun = runProjection(
    dependencies,
    characterId,
    candidate,
    committed.acceptance,
  );
  return Object.freeze({
    version: 1,
    characterId,
    targetView: definition.targetView,
    state: state.state,
    reason: state.reason,
    candidate,
    acceptance: committed.acceptance,
    run: projectedRun.run,
    runProjectionError: projectedRun.error,
    retired: retiredCandidateProjection(definition, dependencies, characterId, candidate),
    execution: executionProjection(definition),
    outcome: committed.outcome,
  });
}

export class CharacterHeadshotCandidateServiceError extends Error {
  readonly code: CharacterManagedReferenceCandidateServiceErrorCode;
  readonly status: number;

  constructor(input: {
    code: CharacterManagedReferenceCandidateServiceErrorCode;
    status: number;
    message: string;
    cause?: unknown;
  }) {
    super(
      input.message,
      input.cause === undefined ? undefined : { cause: input.cause },
    );
    this.name = "CharacterHeadshotCandidateServiceError";
    this.code = input.code;
    this.status = input.status;
  }
}

export type CharacterHeadshotProjectionDependencies =
  CharacterManagedReferenceProjectionDependencies<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;
export type CharacterHeadshotIssueDependencies =
  CharacterManagedReferenceIssueDependencies<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;
export type CharacterHeadshotAcceptDependencies =
  CharacterManagedReferenceAcceptDependencies<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

async function withHeadshotServiceError<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceCandidateServiceError) {
      throw new CharacterHeadshotCandidateServiceError({
        code: error.code,
        status: error.status,
        message: error.message,
        cause: error.cause,
      });
    }
    throw error;
  }
}

export function projectCharacterHeadshotCandidate(
  characterId: string,
  dependencyOverrides: Partial<CharacterHeadshotProjectionDependencies> = {},
): Promise<CharacterHeadshotProjection | null> {
  return withHeadshotServiceError(() =>
    projectCharacterManagedReferenceCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      characterId,
      dependencyOverrides,
    ));
}

export function issueCharacterHeadshotCandidate(
  characterId: string,
  dependencyOverrides: Partial<CharacterHeadshotIssueDependencies> = {},
  request: CharacterManagedReferenceCandidateIssueRequest = {},
): Promise<IssueCharacterHeadshotCandidateResponse> {
  return withHeadshotServiceError(() =>
    issueCharacterManagedReferenceCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      characterId,
      dependencyOverrides,
      request,
    ));
}

export function acceptCharacterHeadshotCandidate(
  characterId: string,
  proof: CharacterHeadshotAcceptanceProof,
  dependencyOverrides: Partial<CharacterHeadshotAcceptDependencies> = {},
): Promise<AcceptCharacterHeadshotCandidateResponse> {
  return withHeadshotServiceError(() =>
    acceptCharacterManagedReferenceCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      characterId,
      proof,
      dependencyOverrides,
    ));
}

// Keep these exact target-specific types visible to server consumers without
// making the generic preparation module a Run, review, or adoption authority.
export type {
  CharacterHeadshotCandidate,
  CharacterHeadshotCandidateAcceptance,
};
