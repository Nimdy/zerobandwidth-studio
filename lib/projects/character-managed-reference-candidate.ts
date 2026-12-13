import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  type CharacterManagedReferenceRecipeDefinition,
} from "@/lib/projects/character-managed-reference-recipe";
import {
  characterManagedReferenceWordsProblem,
  type CharacterManagedReferencePromptOrigin,
  type CharacterManagedReferenceWordsEvidence,
} from "@/lib/projects/character-managed-reference-words";
import type {
  CharacterSourceArtifact,
  CharacterReferenceView,
  ComfyRef,
} from "@/lib/projects/types";

/** Client-safe evidence shapes shared by closed managed-reference Recipes. */
export const CHARACTER_MANAGED_REFERENCE_CANDIDATE_VERSION = 1 as const;

export type CharacterManagedReferenceOperationalStatus =
  | "sovereign"
  | "unverified"
  | "quarantined"
  | "retired";

export type CharacterManagedReferenceTargetSlotSnapshot =
  | Readonly<{ state: "empty" }>
  | Readonly<{
      state: "present";
      ref: ComfyRef;
      artifactId: `sha256:${string}`;
      artifactSha256: string;
      byteLength: number;
    }>;

/** Additional exact Recipe authority; never an identity Source fallback. */
export type CharacterManagedReferenceSupportingArtifact = Readonly<{
  role: string;
  managedView: CharacterReferenceView;
  purpose: string;
  ref: ComfyRef;
  artifactId: `sha256:${string}`;
  artifactSha256: string;
  byteLength: number;
}>;

export type CharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipeDefinition,
> = Readonly<{
  version: typeof CHARACTER_MANAGED_REFERENCE_CANDIDATE_VERSION;
  id: string;
  characterId: string;
  targetView: TDefinition["targetView"];
  characterRevision: string;
  recipe: Readonly<{
    id: TDefinition["recipe"]["id"];
    version: TDefinition["recipe"]["version"];
    qualification: "candidate";
    scope: TDefinition["scope"];
    /**
     * Whose words the candidate binds. "recipe-authored-candidate": the
     * Recipe's, composed with the description (every candidate before
     * 2026-09-28, and every one since whose words equal that default).
     * "artist-edited": the artist's own bytes, on a lane that takes them
     * (`characterManagedReferenceWordsEditable`, the klein set), with the
     * default they replaced recorded by its hash in the intent.
     */
    promptOrigin: CharacterManagedReferencePromptOrigin;
    promptSubmission: "byte-exact-after-producer-acceptance";
  }>;
  package: Readonly<{
    artifactId: string;
    revisionId: string;
    rawSourceSha256: string;
    sourceGraphSha256: string;
    modelManifestSha256: string;
    operationalStatusAtIssue: CharacterManagedReferenceOperationalStatus;
  }>;
  /** The Recipe's exact Image 1 authority, resolved by `characterManagedReferenceImageOne`: the selected source, or the reviewed Full Body a turn binds. */
  sourceArtifact: CharacterSourceArtifact;
  /** Exact non-identity authorities required by this immutable Recipe. */
  supportingArtifacts?: readonly CharacterManagedReferenceSupportingArtifact[];
  sourceSnapshotSha256: string;
  targetSlot: CharacterManagedReferenceTargetSlotSnapshot;
  targetSlotSnapshotSha256: string;
  intent: Readonly<{
    /** The prompt this candidate binds: the Recipe's exact text, composed with the subject's description on a registry-12 Recipe. */
    exactPrompt: string;
    exactPromptSha256: string;
    /**
     * The Recipe's seed, or, on a composing Recipe, a recorded variant when the
     * artist asked for ANOTHER draw (2026-09-05). Every recipe pins one seed so
     * a run is reproducible, and the workbench refused a retry over unchanged
     * inputs because it would return the same bytes; "reject and try again"
     * had no lever. The variant is chosen at issue, written here, hashed into
     * the candidate, and bound as the Run's seed, so the run is exactly as
     * reproducible as before: the seed is on the evidence, not in the Recipe.
     */
    seed: number;
    /** Present only on a composing Recipe (`subjectPrompt`): the artist's description at issue, or null when the record had none. */
    subjectDescription?: string | null;
    /**
     * Present only on an "artist-edited" candidate: the sha256 of the Recipe
     * default the artist's words replaced, composed from `subjectDescription`
     * exactly as issue composed it. The parser recomposes and compares, so an
     * edit is always recorded against the default it was an edit of.
     */
    recipeDefaultPromptSha256?: string;
  }>;
  intentSha256: string;
  issuedAt: string;
  candidateSha256: string;
}>;

/**
 * Deliberately omits prompt text. Acceptance names an immutable preview by
 * hashes; a server must reload stored intent rather than trust request prose.
 */
export interface CharacterManagedReferenceAcceptanceProof {
  readonly candidateId: string;
  readonly candidateSha256: string;
  readonly exactPromptSha256: string;
  readonly intentSha256: string;
  readonly sourceSnapshotSha256: string;
  readonly targetSlotSnapshotSha256: string;
  readonly characterRevision: string;
}

export type CharacterManagedReferenceCandidateAcceptance<
  TDefinition extends CharacterManagedReferenceRecipeDefinition,
> = Readonly<CharacterManagedReferenceAcceptanceProof & {
  version: 1;
  id: string;
  acceptanceSha256: string;
  kind: "producer-input-acceptance";
  characterId: string;
  targetView: TDefinition["targetView"];
  acceptedAt: string;
}>;

export type CharacterManagedReferenceProjectionState =
  | "ready"
  | "candidate"
  | "accepted"
  | "stale"
  | "blocked";

export type CharacterManagedReferenceRunStatus =
  | "admitting"
  | "queued"
  | "claimed"
  | "running"
  | "succeeded"
  | "failed"
  | "stopped";

/** Browser-safe durable Run summary. It exposes no graph inputs or locators. */
export interface CharacterManagedReferenceRunSummary {
  readonly id: string;
  readonly status: CharacterManagedReferenceRunStatus;
  readonly candidateId: string;
  readonly acceptanceId: string;
  readonly error: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly receiptPath: string;
}

export type CharacterManagedReferenceProjection<
  TDefinition extends CharacterManagedReferenceRecipeDefinition,
> = Readonly<{
  version: 1;
  characterId: string;
  targetView: TDefinition["targetView"];
  state: CharacterManagedReferenceProjectionState;
  reason: string | null;
  candidate: CharacterManagedReferenceCandidate<TDefinition> | null;
  acceptance: CharacterManagedReferenceCandidateAcceptance<TDefinition> | null;
  /** Latest exact Run for this current candidate, if one exists. */
  run: CharacterManagedReferenceRunSummary | null;
  /** Read-model capability failures hold the lane instead of hiding a Run. */
  runProjectionError: string | null;
  /**
   * THE CANDIDATE A VERSION BUMP WOULD HAVE HIDDEN (2026-09-05). The newest
   * candidate for this view issued under a RETIRED version of this Recipe,
   * when it is newer than `candidate` or there is no live one. Side v4 went
   * to v5 eight minutes after the owner's Side candidate rendered; the tile
   * blanked and the workbench asked for a new one as if nothing existed.
   * Read-only: it cannot be run or adopted under the live definition, but its
   * render is the artist's work and stays on the table until a new candidate
   * is issued. `outputHref` is the render when its Run succeeded.
   */
  retired: Readonly<{
    recipeVersion: string;
    candidateId: string;
    issuedAt: string;
    run: CharacterManagedReferenceRunSummary | null;
    outputHref: string | null;
    outputSha256: string | null;
    reason: string;
  }> | null;
  /**
   * THE WORDS, ON A LANE THAT TAKES THE ARTIST'S (2026-09-28, the klein set;
   * absent on every other lane, so the 5090's projection is unchanged).
   * `recipeDefault` is what an issue would compose now: the Recipe's text, the
   * lead and the character's description; `execution.exactPromptSha256` is
   * the Recipe's uncomposed text only. `adopted` is whose words drew the view
   * the character holds now, read from the candidate its provenance names.
   */
  words?: Readonly<{
    recipeDefault: Readonly<{ exactPrompt: string; exactPromptSha256: string }>;
    adopted: Readonly<CharacterManagedReferenceWordsEvidence & { candidateId: string }> | null;
  }>;
  execution: Readonly<{
    /** Execution availability is not a quality or Human Verdict claim. */
    available: boolean;
    packageId: string;
    packageRevision: string;
    modelManifestSha256: string;
    exactPromptSha256: string;
    operationalStatus: CharacterManagedReferenceOperationalStatus;
    reason: string;
  }>;
}>;

export type IssueCharacterManagedReferenceCandidateResponse<
  TDefinition extends CharacterManagedReferenceRecipeDefinition,
> = CharacterManagedReferenceProjection<TDefinition> & Readonly<{
  outcome: "issued";
}>;

export type AcceptCharacterManagedReferenceCandidateResponse<
  TDefinition extends CharacterManagedReferenceRecipeDefinition,
> = CharacterManagedReferenceProjection<TDefinition> & Readonly<{
  outcome: "accepted" | "already-accepted";
}>;

export class CharacterManagedReferenceCandidateContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterManagedReferenceCandidateContractError";
  }
}

const SHA256 = /^[0-9a-f]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ACCEPTANCE_PROOF_KEYS = Object.freeze([
  "candidateId",
  "candidateSha256",
  "characterRevision",
  "exactPromptSha256",
  "intentSha256",
  "sourceSnapshotSha256",
  "targetSlotSnapshotSha256",
] as const);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

/**
 * Shared parser for a no-control candidate-issue command. `requestSubject`
 * exists only to keep compatibility adapters' established error copy exact.
 */
export function parseEmptyCharacterManagedReferenceCandidateRequest(
  rawBody: string,
  requestSubject = "Managed Character reference",
): Readonly<Record<never, never>> {
  if (typeof rawBody !== "string") {
    throw new CharacterManagedReferenceCandidateContractError(
      `The ${requestSubject} candidate request body must be JSON.`,
    );
  }
  let value: unknown = {};
  if (rawBody.trim().length > 0) {
    try {
      value = JSON.parse(rawBody) as unknown;
    } catch (error) {
      throw new CharacterManagedReferenceCandidateContractError(
        `The ${requestSubject} candidate request body is not valid JSON.`,
        { cause: error },
      );
    }
  }
  const body = record(value);
  if (!body || Object.keys(body).length !== 0) {
    throw new CharacterManagedReferenceCandidateContractError(
      `The ${requestSubject} candidate request body must be an empty JSON object.`,
    );
  }
  return Object.freeze({});
}

/** ComfyUI's RandomNoise takes large ints; the cockpit's own seeds are 31-bit. */
export const CHARACTER_MANAGED_REFERENCE_MAX_SEED = 2_147_483_647;

export function isCharacterManagedReferenceSeed(value: unknown): value is number {
  return Number.isSafeInteger(value)
    && (value as number) >= 0
    && (value as number) <= CHARACTER_MANAGED_REFERENCE_MAX_SEED;
}

/**
 * What an ISSUE may ask for: nothing (the Recipe's seed), "another" (a fresh
 * recorded seed), or one exact seed (a replay of a variant). On a lane that
 * takes the artist's words (the klein set, 2026-09-28) it may also carry them,
 * as `exactPrompt`, verbatim. Anything else is refused, and on every other
 * lane the prompt is never in a request.
 */
export type CharacterManagedReferenceCandidateIssueRequest = Readonly<{
  seed?: "another" | number;
  /** The artist's words, byte for byte: never trimmed, never appended to. */
  exactPrompt?: string;
}>;

export interface CharacterManagedReferenceCandidateIssueRequestOptions {
  /** True only for a definition that takes the artist's words (`characterManagedReferenceWordsEditable`). */
  readonly words?: boolean;
}

export function parseCharacterManagedReferenceCandidateIssueRequest(
  rawBody: string,
  requestSubject = "Managed Character reference",
  options: CharacterManagedReferenceCandidateIssueRequestOptions = {},
): CharacterManagedReferenceCandidateIssueRequest {
  if (typeof rawBody !== "string") {
    throw new CharacterManagedReferenceCandidateContractError(
      `The ${requestSubject} candidate request body must be JSON.`,
    );
  }
  let value: unknown = {};
  if (rawBody.trim().length > 0) {
    try {
      value = JSON.parse(rawBody) as unknown;
    } catch (error) {
      throw new CharacterManagedReferenceCandidateContractError(
        `The ${requestSubject} candidate request body is not valid JSON.`,
        { cause: error },
      );
    }
  }
  const body = record(value);
  if (!body) {
    throw new CharacterManagedReferenceCandidateContractError(
      `The ${requestSubject} candidate request body must be a JSON object.`,
    );
  }
  const keys = Object.keys(body);
  if (keys.length === 0) return Object.freeze({});
  if (options.words) return wordsIssueRequest(body, requestSubject);
  if (keys.length !== 1 || keys[0] !== "seed" || !(body.seed === "another" || isCharacterManagedReferenceSeed(body.seed))) {
    throw new CharacterManagedReferenceCandidateContractError(
      `The ${requestSubject} candidate request may carry only { seed: "another" } or { seed: <integer> }.`,
    );
  }
  return Object.freeze({ seed: body.seed as "another" | number });
}

/*
 * A words lane's request: a seed, the artist's words, both, or neither. The
 * words are validated for what cannot be bound (empty, over the cap, broken
 * text) and are otherwise passed through untouched; nothing the artist wrote
 * is refused for what it says.
 */
function wordsIssueRequest(
  body: Record<string, unknown>,
  requestSubject: string,
): CharacterManagedReferenceCandidateIssueRequest {
  const keys = Object.keys(body);
  if (
    keys.some((key) => key !== "seed" && key !== "exactPrompt")
    || (Object.hasOwn(body, "seed") && !(body.seed === "another" || isCharacterManagedReferenceSeed(body.seed)))
  ) {
    throw new CharacterManagedReferenceCandidateContractError(
      `The ${requestSubject} candidate request may carry only { seed: "another" | <integer> } and { exactPrompt: <your words> }.`,
    );
  }
  if (Object.hasOwn(body, "exactPrompt")) {
    const problem = characterManagedReferenceWordsProblem(body.exactPrompt);
    if (problem) {
      throw new CharacterManagedReferenceCandidateContractError(
        `The ${requestSubject} words were not accepted: ${problem}`,
      );
    }
  }
  return Object.freeze({
    ...(Object.hasOwn(body, "seed") ? { seed: body.seed as "another" | number } : {}),
    ...(Object.hasOwn(body, "exactPrompt") ? { exactPrompt: body.exactPrompt as string } : {}),
  });
}

/** Build the one shared, prompt-free, hash-only acceptance proof shape. */
export function characterManagedReferenceAcceptanceProof<
  TDefinition extends CharacterManagedReferenceRecipeDefinition,
>(
  candidate: CharacterManagedReferenceCandidate<TDefinition>,
): CharacterManagedReferenceAcceptanceProof {
  return Object.freeze({
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    exactPromptSha256: candidate.intent.exactPromptSha256,
    intentSha256: candidate.intentSha256,
    sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    characterRevision: candidate.characterRevision,
  });
}

/** Fail-closed parser shared by Side and Headshot compatibility surfaces. */
export function parseCharacterManagedReferenceAcceptanceProof(
  value: unknown,
): CharacterManagedReferenceAcceptanceProof | null {
  const body = record(value);
  if (
    !body
    || !hasExactKeys(body, ACCEPTANCE_PROOF_KEYS)
    || typeof body.candidateId !== "string"
    || !UUID_V4.test(body.candidateId)
    || typeof body.characterRevision !== "string"
    || body.characterRevision.trim().length === 0
    || body.characterRevision.length > 200
    || ![
      body.candidateSha256,
      body.exactPromptSha256,
      body.intentSha256,
      body.sourceSnapshotSha256,
      body.targetSlotSnapshotSha256,
    ].every((hash) => typeof hash === "string" && SHA256.test(hash))
  ) {
    return null;
  }
  return Object.freeze({
    candidateId: body.candidateId,
    candidateSha256: body.candidateSha256 as string,
    exactPromptSha256: body.exactPromptSha256 as string,
    intentSha256: body.intentSha256 as string,
    sourceSnapshotSha256: body.sourceSnapshotSha256 as string,
    targetSlotSnapshotSha256: body.targetSlotSnapshotSha256 as string,
    characterRevision: body.characterRevision,
  });
}

// Headshot-specific client exports. These shapes expose no graph, output
// locator, review, or adoption authority.
export const CHARACTER_HEADSHOT_CANDIDATE_VERSION =
  CHARACTER_MANAGED_REFERENCE_CANDIDATE_VERSION;
export const CHARACTER_HEADSHOT_TARGET_VIEW =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.targetView;
export const CHARACTER_HEADSHOT_RECIPE_ID =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.recipe.id;
export const CHARACTER_HEADSHOT_RECIPE_VERSION =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.recipe.version;
export const CHARACTER_HEADSHOT_RESOURCE_TYPE =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.resourceType;
export const CHARACTER_HEADSHOT_SCOPE =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.scope;
export const CHARACTER_HEADSHOT_EVIDENCE_EPOCH =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.evidenceEpoch;
export const CHARACTER_HEADSHOT_FIXED_PROMPT =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.exactPrompt;
export const CHARACTER_HEADSHOT_FIXED_PROMPT_SHA256 =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.exactPromptSha256;
export const CHARACTER_HEADSHOT_FIXED_SEED =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.seed;
export const CHARACTER_HEADSHOT_OUTPUT_NAMESPACE =
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE.outputNamespace;

export type CharacterHeadshotOperationalStatus =
  CharacterManagedReferenceOperationalStatus;
export type CharacterHeadshotTargetSlotSnapshot =
  CharacterManagedReferenceTargetSlotSnapshot;
export type CharacterHeadshotCandidate = CharacterManagedReferenceCandidate<
  typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
>;
export type CharacterHeadshotAcceptanceProof =
  CharacterManagedReferenceAcceptanceProof;
export type CharacterHeadshotCandidateAcceptance =
  CharacterManagedReferenceCandidateAcceptance<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;
export type CharacterHeadshotProjectionState =
  CharacterManagedReferenceProjectionState;
export type CharacterHeadshotRunStatus = CharacterManagedReferenceRunStatus;
export type CharacterHeadshotRunSummary = CharacterManagedReferenceRunSummary;
export type CharacterHeadshotProjection = CharacterManagedReferenceProjection<
  typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
>;
export type IssueCharacterHeadshotCandidateResponse =
  IssueCharacterManagedReferenceCandidateResponse<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;
export type AcceptCharacterHeadshotCandidateResponse =
  AcceptCharacterManagedReferenceCandidateResponse<
    typeof CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE
  >;

export class CharacterHeadshotCandidateContractError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterHeadshotCandidateContractError";
  }
}

export function parseIssueCharacterHeadshotCandidateRequest(
  rawBody: string,
): Readonly<Record<never, never>> {
  try {
    return parseEmptyCharacterManagedReferenceCandidateRequest(
      rawBody,
      "Character Headshot",
    );
  } catch (error) {
    if (error instanceof CharacterManagedReferenceCandidateContractError) {
      throw new CharacterHeadshotCandidateContractError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function characterHeadshotAcceptanceProof(
  candidate: CharacterHeadshotCandidate,
): CharacterHeadshotAcceptanceProof {
  return characterManagedReferenceAcceptanceProof(candidate);
}

export function parseCharacterHeadshotAcceptanceProof(
  value: unknown,
): CharacterHeadshotAcceptanceProof | null {
  return parseCharacterManagedReferenceAcceptanceProof(value);
}
