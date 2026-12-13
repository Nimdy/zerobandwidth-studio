import "server-only";

import { randomUUID } from "node:crypto";

import {
  characterManagedReferencePackage,
  type CharacterManagedReferencePackage,
} from "@/lib/comfy/character-managed-reference-package";
import { sha256Hex, stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  CHARACTER_MANAGED_REFERENCE_CANDIDATE_VERSION,
  characterManagedReferenceAcceptanceProof,
  parseCharacterManagedReferenceAcceptanceProof,
  type CharacterHeadshotAcceptanceProof,
  type CharacterHeadshotCandidate,
  type CharacterHeadshotCandidateAcceptance,
  type CharacterHeadshotTargetSlotSnapshot,
  type CharacterManagedReferenceAcceptanceProof,
  type CharacterManagedReferenceCandidate,
  type CharacterManagedReferenceCandidateAcceptance,
  type CharacterManagedReferenceOperationalStatus,
  type CharacterManagedReferenceSupportingArtifact,
  type CharacterManagedReferenceTargetSlotSnapshot,
  isCharacterManagedReferenceSeed,
} from "@/lib/projects/character-managed-reference-candidate";
import {
  CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
  characterManagedReferenceAllowedSourceLabel,
  characterManagedReferenceRecipeForIdentity,
  characterManagedReferenceSourceIsAllowed,
  characterManagedReferenceSubject,
  type CharacterManagedReferenceRecipe,
  characterManagedReferenceSubjectDescription,
  composeCharacterManagedReferencePrompt,
} from "@/lib/projects/character-managed-reference-recipe";
import { isValidCharacterSourceArtifact } from "@/lib/projects/character-source";
import {
  CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN,
  CHARACTER_MANAGED_REFERENCE_RECIPE_AUTHORED_ORIGIN,
  characterManagedReferenceWordsEditable,
  characterManagedReferenceWordsProblem,
  type CharacterManagedReferencePromptOrigin,
} from "@/lib/projects/character-managed-reference-words";
import type { CharacterSourceArtifact, ComfyRef } from "@/lib/projects/types";

const SHA256 = /^[0-9a-f]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const OPERATIONAL_STATUSES = new Set<CharacterManagedReferenceOperationalStatus>([
  "sovereign",
  "unverified",
  "quarantined",
  "retired",
]);

export interface CharacterManagedReferencePackageEvidence {
  readonly artifactId: CharacterManagedReferencePackage["packageId"];
  readonly revisionId: CharacterManagedReferencePackage["packageRevision"];
  readonly rawSourceSha256: CharacterManagedReferencePackage["rawSourceSha256"];
  readonly sourceGraphSha256: CharacterManagedReferencePackage["sourceGraphSha256"];
  readonly modelManifestSha256: CharacterManagedReferencePackage["modelManifestSha256"];
  readonly operationalStatusAtIssue: CharacterManagedReferenceOperationalStatus;
}

export interface CreateCharacterManagedReferenceCandidateInput {
  /**
   * A recorded seed variant, when the artist asked for another draw; the
   * Recipe's seed otherwise. Only a composing Recipe (registry 12+) accepts
   * one; a retired version binds its fixed seed and refuses a variant.
   */
  readonly seed?: number;
  /**
   * The character's description at issue, read from the record by the server.
   * A composing Recipe (registry 12) writes it into the prompt and onto the
   * candidate; a retired version ignores it. Absent or blank means none.
   */
  readonly subjectDescription?: string | null;
  /**
   * The artist's words (2026-09-28), on a definition that takes them
   * (`characterManagedReferenceWordsEditable`). Bound byte for byte. Words
   * equal to the Recipe default composed from `subjectDescription` are the
   * Recipe's, and issue exactly as if none were sent; anything else records
   * the origin "artist-edited" and the default's hash beside it.
   */
  readonly exactPrompt?: string;
  readonly id?: string;
  readonly issuedAt?: string;
  readonly characterId: string;
  readonly characterRevision: string;
  readonly sourceArtifact: CharacterSourceArtifact;
  readonly supportingArtifacts?: readonly CharacterManagedReferenceSupportingArtifact[];
  readonly targetSlot: CharacterManagedReferenceTargetSlotSnapshot;
  readonly packageEvidence: CharacterManagedReferencePackageEvidence;
}

export interface CreateCharacterManagedReferenceAcceptanceInput<
  TDefinition extends CharacterManagedReferenceRecipe,
> {
  readonly id?: string;
  readonly acceptedAt?: string;
  readonly candidate: CharacterManagedReferenceCandidate<TDefinition>;
  readonly proof: CharacterManagedReferenceAcceptanceProof;
}

export class CharacterManagedReferenceEvidenceIntegrityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterManagedReferenceEvidenceIntegrityError";
  }
}

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  const registered = characterManagedReferenceRecipeForIdentity(
    definition.recipe,
  );
  if (registered !== definition) {
    throw new CharacterManagedReferenceEvidenceIntegrityError(
      "Managed Character reference evidence requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

/**
 * Validate Candidate JSON against the exact current or retired Recipe version
 * named inside the immutable record. This is a parse-only boundary; it grants
 * no preparation, acceptance, Run, review, or adoption authority.
 */
export function registeredCharacterManagedReferenceCandidateJsonIsValid(
  json: string,
): boolean {
  try {
    const value = JSON.parse(json) as unknown;
    const candidate = record(value);
    const recipe = record(candidate?.recipe);
    const definition = recipe && characterManagedReferenceRecipeForIdentity({
      id: recipe.id,
      version: recipe.version,
    });
    return !!definition
      && !!parseStoredCharacterManagedReferenceCandidate(definition, value);
  } catch {
    return false;
  }
}

function subject(definition: CharacterManagedReferenceRecipe): string {
  return characterManagedReferenceSubject(definition);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/*
 * THE PROMPT IS THE RECIPE'S, RECOMPOSED. A retired version binds `exactPrompt`
 * verbatim. A composing version (registry 12) binds exactly what
 * `composeCharacterManagedReferencePrompt` makes of ITS OWN stored description,
 * hashed by the same function that hashed it at issue, so a stored candidate
 * whose description, prompt or hash disagree with each other is refused as a
 * whole. Nothing about the prompt is trusted from the record itself.
 *
 * OR IT IS THE ARTIST'S, AND SAYS SO (2026-09-28). On a lane that takes the
 * artist's words, an "artist-edited" candidate binds its own bytes. What is
 * still recomposed is the DEFAULT they replaced: its hash must be what the
 * Recipe composes from the stored description, the words must differ from it
 * (an edit equal to the default is recipe-authored, never relabelled), and the
 * words must be bindable. A self-consistent record that merely claims the
 * label on any other lane is refused here, before any Run can see it.
 */
function validIntent(
  definition: CharacterManagedReferenceRecipe,
  intent: Record<string, unknown>,
  origin: CharacterManagedReferencePromptOrigin,
): boolean {
  if (origin === CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN) {
    return validArtistEditedIntent(definition, intent);
  }
  // A composing Recipe may carry a recorded seed variant; a retired one binds its fixed seed.
  if (definition.subjectPrompt ? !isCharacterManagedReferenceSeed(intent.seed) : intent.seed !== definition.seed) return false;
  if (!definition.subjectPrompt) {
    return exactKeys(intent, ["exactPrompt", "exactPromptSha256", "seed"])
      && intent.exactPrompt === definition.exactPrompt
      && intent.exactPromptSha256 === definition.exactPromptSha256;
  }
  if (!exactKeys(intent, ["exactPrompt", "exactPromptSha256", "seed", "subjectDescription"])) return false;
  const description = intent.subjectDescription;
  if (description !== null && (typeof description !== "string" || description !== characterManagedReferenceSubjectDescription(description))) return false;
  const expected = composeCharacterManagedReferencePrompt(definition, description as string | null);
  return intent.exactPrompt === expected && intent.exactPromptSha256 === sha256Hex(expected);
}

function validArtistEditedIntent(
  definition: CharacterManagedReferenceRecipe,
  intent: Record<string, unknown>,
): boolean {
  // The lane rule (`characterManagedReferenceWordsEditable`) is `validRecipe`'s; this reads the words themselves.
  if (
    !definition.subjectPrompt
    || !exactKeys(intent, ["exactPrompt", "exactPromptSha256", "recipeDefaultPromptSha256", "seed", "subjectDescription"])
    || !isCharacterManagedReferenceSeed(intent.seed)
  ) return false;
  const description = intent.subjectDescription;
  if (description !== null && (typeof description !== "string" || description !== characterManagedReferenceSubjectDescription(description))) return false;
  const recipeDefault = composeCharacterManagedReferencePrompt(definition, description as string | null);
  return intent.recipeDefaultPromptSha256 === sha256Hex(recipeDefault)
    && characterManagedReferenceWordsProblem(intent.exactPrompt) === null
    && intent.exactPrompt !== recipeDefault
    && intent.exactPromptSha256 === sha256Hex(intent.exactPrompt as string);
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function validNonBlank(value: unknown, max = 500): value is string {
  return typeof value === "string"
    && value.trim().length > 0
    && value.length <= max;
}

function validRef(value: unknown): value is ComfyRef {
  const ref = record(value);
  return !!ref
    && exactKeys(ref, ["filename", "subfolder", "type"])
    && validNonBlank(ref.filename, 512)
    && typeof ref.subfolder === "string"
    && ref.subfolder.length <= 1_024
    && (ref.type === "input" || ref.type === "output")
    && !ref.filename.includes("..")
    && !ref.filename.includes("/")
    && !ref.filename.includes("\\")
    && !ref.subfolder.includes("..");
}

function cloneRef(ref: ComfyRef): ComfyRef {
  return Object.freeze({
    filename: ref.filename,
    subfolder: ref.subfolder,
    type: ref.type,
  });
}

function validSourceArtifact(
  definition: CharacterManagedReferenceRecipe,
  value: unknown,
): value is CharacterSourceArtifact {
  const source = record(value);
  const selectedFrom = record(source?.selectedFrom);
  return !!source
    && exactKeys(source, [
      "artifactId",
      "artifactSha256",
      "byteLength",
      "provenance",
      "ref",
      "selectedAt",
      "selectedFrom",
    ])
    && validRef(source.ref)
    && typeof source.artifactSha256 === "string"
    && SHA256.test(source.artifactSha256)
    && source.artifactId === `sha256:${source.artifactSha256}`
    && Number.isSafeInteger(source.byteLength)
    && (source.byteLength as number) > 0
    && (
      source.provenance === "source-upload"
      || source.provenance === "generated-derivative"
      || source.provenance === "legacy-preserved"
    )
    && validNonBlank(source.selectedAt, 200)
    && !!selectedFrom
    && exactKeys(selectedFrom, ["kind", "view"])
    && selectedFrom.kind === "managed-view"
    && characterManagedReferenceSourceIsAllowed(definition, selectedFrom.view)
    && isValidCharacterSourceArtifact(source as unknown as CharacterSourceArtifact);
}

function cloneSourceArtifact(source: CharacterSourceArtifact): CharacterSourceArtifact {
  return Object.freeze({
    ref: cloneRef(source.ref),
    artifactId: source.artifactId,
    artifactSha256: source.artifactSha256,
    byteLength: source.byteLength,
    provenance: source.provenance,
    selectedFrom: Object.freeze({
      kind: "managed-view",
      view: source.selectedFrom.view,
    }),
    selectedAt: source.selectedAt,
  });
}

function validTargetSlot(
  value: unknown,
): value is CharacterManagedReferenceTargetSlotSnapshot {
  const slot = record(value);
  if (!slot) return false;
  if (slot.state === "empty") return exactKeys(slot, ["state"]);
  return slot.state === "present"
    && exactKeys(slot, [
      "artifactId",
      "artifactSha256",
      "byteLength",
      "ref",
      "state",
    ])
    && validRef(slot.ref)
    && typeof slot.artifactSha256 === "string"
    && SHA256.test(slot.artifactSha256)
    && slot.artifactId === `sha256:${slot.artifactSha256}`
    && Number.isSafeInteger(slot.byteLength)
    && (slot.byteLength as number) > 0;
}

function cloneTargetSlot(
  slot: CharacterManagedReferenceTargetSlotSnapshot,
): CharacterManagedReferenceTargetSlotSnapshot {
  if (slot.state === "empty") return Object.freeze({ state: "empty" });
  return Object.freeze({
    state: "present",
    ref: cloneRef(slot.ref),
    artifactId: slot.artifactId,
    artifactSha256: slot.artifactSha256,
    byteLength: slot.byteLength,
  });
}

function validPackageEvidence(
  definition: CharacterManagedReferenceRecipe,
  value: unknown,
): value is CharacterManagedReferencePackageEvidence {
  const evidence = record(value);
  const expected = characterManagedReferencePackage(definition);
  return !!evidence
    && exactKeys(evidence, [
      "artifactId",
      "modelManifestSha256",
      "operationalStatusAtIssue",
      "rawSourceSha256",
      "revisionId",
      "sourceGraphSha256",
    ])
    && evidence.artifactId === expected.packageId
    && evidence.revisionId === expected.packageRevision
    && evidence.rawSourceSha256 === expected.rawSourceSha256
    && evidence.sourceGraphSha256 === expected.sourceGraphSha256
    && evidence.modelManifestSha256 === expected.modelManifestSha256
    && OPERATIONAL_STATUSES.has(
      evidence.operationalStatusAtIssue as CharacterManagedReferenceOperationalStatus,
    );
}

function validSupportingArtifact(
  definition: CharacterManagedReferenceRecipe,
  value: unknown,
  index: number,
): value is CharacterManagedReferenceSupportingArtifact {
  const artifact = record(value);
  const rule = definition.supportingSourceRules?.[index];
  return !!artifact
    && !!rule
    && exactKeys(artifact, [
      "artifactId",
      "artifactSha256",
      "byteLength",
      "managedView",
      "purpose",
      "ref",
      "role",
    ])
    && artifact.role === rule.role
    && artifact.managedView === rule.managedView
    && artifact.purpose === rule.purpose
    && validRef(artifact.ref)
    && typeof artifact.artifactSha256 === "string"
    && SHA256.test(artifact.artifactSha256)
    && artifact.artifactId === `sha256:${artifact.artifactSha256}`
    && Number.isSafeInteger(artifact.byteLength)
    && (artifact.byteLength as number) > 0;
}

function validSupportingArtifacts(
  definition: CharacterManagedReferenceRecipe,
  value: unknown,
): value is readonly CharacterManagedReferenceSupportingArtifact[] {
  const rules = definition.supportingSourceRules ?? [];
  return Array.isArray(value)
    && value.length === rules.length
    && value.every((artifact, index) =>
      validSupportingArtifact(definition, artifact, index));
}

function cloneSupportingArtifacts(
  artifacts: readonly CharacterManagedReferenceSupportingArtifact[],
): readonly CharacterManagedReferenceSupportingArtifact[] {
  return Object.freeze(artifacts.map((artifact) => Object.freeze({
    role: artifact.role,
    managedView: artifact.managedView,
    purpose: artifact.purpose,
    ref: cloneRef(artifact.ref),
    artifactId: artifact.artifactId,
    artifactSha256: artifact.artifactSha256,
    byteLength: artifact.byteLength,
  })));
}

/** The candidate's prompt origin when its Recipe block is exact for this definition, else null. */
function validRecipe(
  definition: CharacterManagedReferenceRecipe,
  value: unknown,
): CharacterManagedReferencePromptOrigin | null {
  const recipe = record(value);
  const exact = !!recipe
    && exactKeys(recipe, [
      "id",
      "promptOrigin",
      "promptSubmission",
      "qualification",
      "scope",
      "version",
    ])
    && recipe.id === definition.recipe.id
    && recipe.version === definition.recipe.version
    && recipe.qualification === "candidate"
    && recipe.scope === definition.scope
    && recipe.promptSubmission === "byte-exact-after-producer-acceptance";
  if (!exact) return null;
  if (recipe.promptOrigin === CHARACTER_MANAGED_REFERENCE_RECIPE_AUTHORED_ORIGIN) {
    return CHARACTER_MANAGED_REFERENCE_RECIPE_AUTHORED_ORIGIN;
  }
  // Only a lane that takes the artist's words may carry them (the klein set).
  return recipe.promptOrigin === CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN
    && characterManagedReferenceWordsEditable(definition)
    ? CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN
    : null;
}

function clonePackageEvidence(
  evidence: CharacterManagedReferencePackageEvidence,
): CharacterManagedReferencePackageEvidence {
  return Object.freeze({ ...evidence });
}

export function characterManagedReferenceSourceSnapshotSha256<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  sourceArtifact: CharacterSourceArtifact,
  supportingArtifacts: readonly CharacterManagedReferenceSupportingArtifact[] = [],
): string {
  exactDefinition(definition);
  if (!validSourceArtifact(definition, sourceArtifact)) {
    throw new CharacterManagedReferenceEvidenceIntegrityError(
      `${subject(definition)} candidate requires an exact ${characterManagedReferenceAllowedSourceLabel(definition)} Source Artifact.`,
    );
  }
  if (!validSupportingArtifacts(definition, supportingArtifacts)) {
    throw new CharacterManagedReferenceEvidenceIntegrityError(
      `${subject(definition)} candidate supporting authority is missing or malformed.`,
    );
  }
  const source = cloneSourceArtifact(sourceArtifact);
  if (supportingArtifacts.length === 0) {
    // Preserve existing candidate hashes for Recipes without supporting inputs.
    return stableJsonSha256(source);
  }
  return stableJsonSha256({
    sourceArtifact: source,
    supportingArtifacts: cloneSupportingArtifacts(supportingArtifacts),
  });
}

export function characterManagedReferenceTargetSlotSnapshotSha256<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  targetSlot: CharacterManagedReferenceTargetSlotSnapshot,
): string {
  exactDefinition(definition);
  if (!validTargetSlot(targetSlot)) {
    throw new CharacterManagedReferenceEvidenceIntegrityError(
      `${subject(definition)} candidate target-slot evidence is malformed.`,
    );
  }
  return stableJsonSha256(cloneTargetSlot(targetSlot));
}

export function characterManagedReferenceCandidateSha256<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  candidate: Omit<
    CharacterManagedReferenceCandidate<TDefinition>,
    "candidateSha256"
  >,
): string {
  return stableJsonSha256(candidate);
}

export function characterManagedReferenceAcceptanceSha256<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  acceptance: Omit<
    CharacterManagedReferenceCandidateAcceptance<TDefinition>,
    "acceptanceSha256"
  >,
): string {
  return stableJsonSha256(acceptance);
}

export function createCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: CreateCharacterManagedReferenceCandidateInput,
): CharacterManagedReferenceCandidate<TDefinition> {
  exactDefinition(definition);
  const id = input.id ?? randomUUID();
  const issuedAt = input.issuedAt ?? new Date().toISOString();
  if (
    !UUID_V4.test(id)
    || !validNonBlank(input.characterId, 200)
    || !validNonBlank(input.characterRevision, 200)
    || !validNonBlank(issuedAt, 200)
    || !validSourceArtifact(definition, input.sourceArtifact)
    || !validSupportingArtifacts(
      definition,
      input.supportingArtifacts ?? [],
    )
    || !validTargetSlot(input.targetSlot)
    || !validPackageEvidence(definition, input.packageEvidence)
  ) {
    throw new CharacterManagedReferenceEvidenceIntegrityError(
      `${subject(definition)} candidate input is malformed or outside the fixed Recipe.`,
    );
  }
  const sourceArtifact = cloneSourceArtifact(input.sourceArtifact);
  const supportingArtifacts = cloneSupportingArtifacts(
    input.supportingArtifacts ?? [],
  );
  const targetSlot = cloneTargetSlot(input.targetSlot);
  const subjectDescription = definition.subjectPrompt
    ? characterManagedReferenceSubjectDescription(input.subjectDescription)
    : undefined;
  const recipeDefault = composeCharacterManagedReferencePrompt(definition, subjectDescription ?? null);
  if (input.seed !== undefined && !(definition.subjectPrompt && isCharacterManagedReferenceSeed(input.seed))) {
    throw new CharacterManagedReferenceEvidenceIntegrityError(
      `${subject(definition)} candidate seed variant is malformed or outside the fixed Recipe.`,
    );
  }
  if (input.exactPrompt !== undefined) {
    const problem = characterManagedReferenceWordsProblem(input.exactPrompt);
    if (!characterManagedReferenceWordsEditable(definition) || problem) {
      throw new CharacterManagedReferenceEvidenceIntegrityError(
        problem
          ? `${subject(definition)} words cannot be bound: ${problem}`
          : `${subject(definition)} binds the Recipe's words; this lane does not take the artist's.`,
      );
    }
  }
  // Words equal to the default ARE the Recipe's: "Reset to Recipe default" issues an old-shape candidate.
  const artistEdited = input.exactPrompt !== undefined && input.exactPrompt !== recipeDefault;
  const exactPrompt = artistEdited ? input.exactPrompt as string : recipeDefault;
  const intent = Object.freeze({
    exactPrompt,
    exactPromptSha256: definition.subjectPrompt ? sha256Hex(exactPrompt) : definition.exactPromptSha256,
    seed: input.seed ?? definition.seed,
    ...(definition.subjectPrompt ? { subjectDescription } : {}),
    ...(artistEdited ? { recipeDefaultPromptSha256: sha256Hex(recipeDefault) } : {}),
  });
  const material: Omit<
    CharacterManagedReferenceCandidate<TDefinition>,
    "candidateSha256"
  > = {
    version: CHARACTER_MANAGED_REFERENCE_CANDIDATE_VERSION,
    id,
    characterId: input.characterId,
    targetView: definition.targetView,
    characterRevision: input.characterRevision,
    recipe: Object.freeze({
      id: definition.recipe.id,
      version: definition.recipe.version,
      qualification: "candidate",
      scope: definition.scope,
      promptOrigin: artistEdited
        ? CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN
        : CHARACTER_MANAGED_REFERENCE_RECIPE_AUTHORED_ORIGIN,
      promptSubmission: "byte-exact-after-producer-acceptance",
    }),
    package: clonePackageEvidence(input.packageEvidence),
    sourceArtifact,
    ...(supportingArtifacts.length > 0 ? { supportingArtifacts } : {}),
    sourceSnapshotSha256: characterManagedReferenceSourceSnapshotSha256(
      definition,
      sourceArtifact,
      supportingArtifacts,
    ),
    targetSlot,
    targetSlotSnapshotSha256: characterManagedReferenceTargetSlotSnapshotSha256(
      definition,
      targetSlot,
    ),
    intent,
    intentSha256: stableJsonSha256(intent),
    issuedAt,
  };
  return Object.freeze({
    ...material,
    candidateSha256: characterManagedReferenceCandidateSha256(material),
  });
}

export function parseStoredCharacterManagedReferenceCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: unknown,
): CharacterManagedReferenceCandidate<TDefinition> | null {
  exactDefinition(definition);
  const candidate = record(value);
  const intent = record(candidate?.intent);
  const origin = validRecipe(definition, candidate?.recipe);
  const requiresSupportingArtifacts =
    (definition.supportingSourceRules?.length ?? 0) > 0;
  const candidateKeys = [
    "candidateSha256",
    "characterId",
    "characterRevision",
    "id",
    "intent",
    "intentSha256",
    "issuedAt",
    "package",
    "recipe",
    "sourceArtifact",
    "sourceSnapshotSha256",
    ...(requiresSupportingArtifacts ? ["supportingArtifacts"] : []),
    "targetSlot",
    "targetSlotSnapshotSha256",
    "targetView",
    "version",
  ];
  if (
    !candidate
    || !exactKeys(candidate, candidateKeys)
    || candidate.version !== CHARACTER_MANAGED_REFERENCE_CANDIDATE_VERSION
    || typeof candidate.id !== "string"
    || !UUID_V4.test(candidate.id)
    || !validNonBlank(candidate.characterId, 200)
    || !validNonBlank(candidate.characterRevision, 200)
    || candidate.targetView !== definition.targetView
    || !origin
    || !validPackageEvidence(definition, candidate.package)
    || !validSourceArtifact(definition, candidate.sourceArtifact)
    || !validSupportingArtifacts(
      definition,
      candidate.supportingArtifacts ?? [],
    )
    || !validTargetSlot(candidate.targetSlot)
    || !intent
    || !validIntent(definition, intent, origin)
    || !validNonBlank(candidate.issuedAt, 200)
    || typeof candidate.sourceSnapshotSha256 !== "string"
    || typeof candidate.targetSlotSnapshotSha256 !== "string"
    || typeof candidate.intentSha256 !== "string"
    || typeof candidate.candidateSha256 !== "string"
    || ![
      candidate.sourceSnapshotSha256,
      candidate.targetSlotSnapshotSha256,
      candidate.intentSha256,
      candidate.candidateSha256,
    ].every((hash) => SHA256.test(hash))
  ) return null;

  const sourceArtifact = cloneSourceArtifact(candidate.sourceArtifact);
  const supportingArtifacts = cloneSupportingArtifacts(
    (candidate.supportingArtifacts ?? []) as readonly CharacterManagedReferenceSupportingArtifact[],
  );
  const targetSlot = cloneTargetSlot(candidate.targetSlot);
  const parsedIntent = Object.freeze({
    exactPrompt: intent.exactPrompt as string,
    exactPromptSha256: intent.exactPromptSha256 as string,
    seed: intent.seed as number,
    ...(definition.subjectPrompt
      ? { subjectDescription: intent.subjectDescription as string | null }
      : {}),
    // Copied from the validated record, or every edited candidate re-hashes to another digest and reads as null.
    ...(origin === CHARACTER_MANAGED_REFERENCE_ARTIST_EDITED_ORIGIN
      ? { recipeDefaultPromptSha256: intent.recipeDefaultPromptSha256 as string }
      : {}),
  });
  const material: Omit<
    CharacterManagedReferenceCandidate<TDefinition>,
    "candidateSha256"
  > = {
    version: CHARACTER_MANAGED_REFERENCE_CANDIDATE_VERSION,
    id: candidate.id,
    characterId: candidate.characterId,
    targetView: definition.targetView,
    characterRevision: candidate.characterRevision,
    recipe: Object.freeze({
      id: definition.recipe.id,
      version: definition.recipe.version,
      qualification: "candidate",
      scope: definition.scope,
      promptOrigin: origin,
      promptSubmission: "byte-exact-after-producer-acceptance",
    }),
    package: clonePackageEvidence(
      candidate.package as unknown as CharacterManagedReferencePackageEvidence,
    ),
    sourceArtifact,
    ...(supportingArtifacts.length > 0 ? { supportingArtifacts } : {}),
    sourceSnapshotSha256: candidate.sourceSnapshotSha256,
    targetSlot,
    targetSlotSnapshotSha256: candidate.targetSlotSnapshotSha256,
    intent: parsedIntent,
    intentSha256: candidate.intentSha256,
    issuedAt: candidate.issuedAt,
  };
  if (
    material.sourceSnapshotSha256
      !== characterManagedReferenceSourceSnapshotSha256(
        definition,
        sourceArtifact,
        supportingArtifacts,
      )
    || material.targetSlotSnapshotSha256
      !== characterManagedReferenceTargetSlotSnapshotSha256(definition, targetSlot)
    || material.intentSha256 !== stableJsonSha256(parsedIntent)
    || candidate.candidateSha256
      !== characterManagedReferenceCandidateSha256(material)
  ) return null;
  return Object.freeze({
    ...material,
    candidateSha256: candidate.candidateSha256,
  });
}

export function characterManagedReferenceProofMatchesCandidate<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  proof: CharacterManagedReferenceAcceptanceProof,
  candidate: CharacterManagedReferenceCandidate<TDefinition>,
): boolean {
  exactDefinition(definition);
  const parsed = parseCharacterManagedReferenceAcceptanceProof(proof);
  if (!parsed) return false;
  const expected = characterManagedReferenceAcceptanceProof(candidate);
  return Object.keys(expected).every(
    (key) => parsed[key as keyof CharacterManagedReferenceAcceptanceProof]
      === expected[key as keyof CharacterManagedReferenceAcceptanceProof],
  );
}

export function createCharacterManagedReferenceCandidateAcceptance<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  input: CreateCharacterManagedReferenceAcceptanceInput<TDefinition>,
): CharacterManagedReferenceCandidateAcceptance<TDefinition> {
  exactDefinition(definition);
  const id = input.id ?? randomUUID();
  const acceptedAt = input.acceptedAt ?? new Date().toISOString();
  if (
    !UUID_V4.test(id)
    || !validNonBlank(acceptedAt, 200)
    || !characterManagedReferenceProofMatchesCandidate(
      definition,
      input.proof,
      input.candidate,
    )
  ) {
    throw new CharacterManagedReferenceEvidenceIntegrityError(
      `${subject(definition)} acceptance does not name the exact immutable candidate.`,
    );
  }
  const material: Omit<
    CharacterManagedReferenceCandidateAcceptance<TDefinition>,
    "acceptanceSha256"
  > = {
    version: 1,
    id,
    kind: "producer-input-acceptance",
    candidateId: input.proof.candidateId,
    candidateSha256: input.proof.candidateSha256,
    characterId: input.candidate.characterId,
    targetView: definition.targetView,
    exactPromptSha256: input.proof.exactPromptSha256,
    intentSha256: input.proof.intentSha256,
    sourceSnapshotSha256: input.proof.sourceSnapshotSha256,
    targetSlotSnapshotSha256: input.proof.targetSlotSnapshotSha256,
    characterRevision: input.proof.characterRevision,
    acceptedAt,
  };
  return Object.freeze({
    ...material,
    acceptanceSha256: characterManagedReferenceAcceptanceSha256(material),
  });
}

export function parseStoredCharacterManagedReferenceCandidateAcceptance<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  value: unknown,
): CharacterManagedReferenceCandidateAcceptance<TDefinition> | null {
  exactDefinition(definition);
  const acceptance = record(value);
  if (
    !acceptance
    || !exactKeys(acceptance, [
      "acceptanceSha256",
      "acceptedAt",
      "candidateId",
      "candidateSha256",
      "characterId",
      "characterRevision",
      "exactPromptSha256",
      "id",
      "intentSha256",
      "kind",
      "sourceSnapshotSha256",
      "targetSlotSnapshotSha256",
      "targetView",
      "version",
    ])
    || acceptance.version !== 1
    || typeof acceptance.id !== "string"
    || !UUID_V4.test(acceptance.id)
    || acceptance.kind !== "producer-input-acceptance"
    || typeof acceptance.candidateId !== "string"
    || !UUID_V4.test(acceptance.candidateId)
    || !validNonBlank(acceptance.characterId, 200)
    || acceptance.targetView !== definition.targetView
    || !validNonBlank(acceptance.characterRevision, 200)
    || !validNonBlank(acceptance.acceptedAt, 200)
    || ![
      acceptance.acceptanceSha256,
      acceptance.candidateSha256,
      acceptance.exactPromptSha256,
      acceptance.intentSha256,
      acceptance.sourceSnapshotSha256,
      acceptance.targetSlotSnapshotSha256,
    ].every((hash) => typeof hash === "string" && SHA256.test(hash))
  ) return null;
  const material: Omit<
    CharacterManagedReferenceCandidateAcceptance<TDefinition>,
    "acceptanceSha256"
  > = {
    version: 1,
    id: acceptance.id,
    kind: "producer-input-acceptance",
    candidateId: acceptance.candidateId,
    candidateSha256: acceptance.candidateSha256 as string,
    characterId: acceptance.characterId,
    targetView: definition.targetView,
    exactPromptSha256: acceptance.exactPromptSha256 as string,
    intentSha256: acceptance.intentSha256 as string,
    sourceSnapshotSha256: acceptance.sourceSnapshotSha256 as string,
    targetSlotSnapshotSha256: acceptance.targetSlotSnapshotSha256 as string,
    characterRevision: acceptance.characterRevision,
    acceptedAt: acceptance.acceptedAt,
  };
  if (
    acceptance.acceptanceSha256
      !== characterManagedReferenceAcceptanceSha256(material)
  ) return null;
  return Object.freeze({
    ...material,
    acceptanceSha256: acceptance.acceptanceSha256 as string,
  });
}

export function parseStoredCharacterManagedReferenceCandidateJson<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  json: string,
): CharacterManagedReferenceCandidate<TDefinition> | null {
  try {
    return parseStoredCharacterManagedReferenceCandidate(
      definition,
      JSON.parse(json) as unknown,
    );
  } catch {
    return null;
  }
}

export function parseStoredCharacterManagedReferenceAcceptanceJson<
  TDefinition extends CharacterManagedReferenceRecipe,
>(
  definition: TDefinition,
  json: string,
): CharacterManagedReferenceCandidateAcceptance<TDefinition> | null {
  try {
    return parseStoredCharacterManagedReferenceCandidateAcceptance(
      definition,
      JSON.parse(json) as unknown,
    );
  } catch {
    return null;
  }
}

// Headshot-specific bounded evidence helpers. They create no storage, route,
// Run, or adoption authority.
export type CharacterHeadshotPackageEvidence =
  CharacterManagedReferencePackageEvidence;
export type CreateCharacterHeadshotCandidateInput =
  CreateCharacterManagedReferenceCandidateInput;
export interface CreateCharacterHeadshotAcceptanceInput {
  readonly id?: string;
  readonly acceptedAt?: string;
  readonly candidate: CharacterHeadshotCandidate;
  readonly proof: CharacterHeadshotAcceptanceProof;
}

export class CharacterHeadshotEvidenceIntegrityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "CharacterHeadshotEvidenceIntegrityError";
  }
}

function withHeadshotIntegrityError<T>(operation: () => T): T {
  try {
    return operation();
  } catch (error) {
    if (error instanceof CharacterManagedReferenceEvidenceIntegrityError) {
      throw new CharacterHeadshotEvidenceIntegrityError(
        error.message,
        error.cause === undefined ? undefined : { cause: error.cause },
      );
    }
    throw error;
  }
}

export function characterHeadshotSourceSnapshotSha256(
  sourceArtifact: CharacterSourceArtifact,
): string {
  return withHeadshotIntegrityError(() =>
    characterManagedReferenceSourceSnapshotSha256(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      sourceArtifact,
    ));
}

export function characterHeadshotTargetSlotSnapshotSha256(
  targetSlot: CharacterHeadshotTargetSlotSnapshot,
): string {
  return withHeadshotIntegrityError(() =>
    characterManagedReferenceTargetSlotSnapshotSha256(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      targetSlot,
    ));
}

export function characterHeadshotCandidateSha256(
  candidate: Omit<CharacterHeadshotCandidate, "candidateSha256">,
): string {
  return characterManagedReferenceCandidateSha256(candidate);
}

export function characterHeadshotAcceptanceSha256(
  acceptance: Omit<CharacterHeadshotCandidateAcceptance, "acceptanceSha256">,
): string {
  return characterManagedReferenceAcceptanceSha256(acceptance);
}

export function createCharacterHeadshotCandidate(
  input: CreateCharacterHeadshotCandidateInput,
): CharacterHeadshotCandidate {
  return withHeadshotIntegrityError(() =>
    createCharacterManagedReferenceCandidate(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      input,
    ));
}

export function parseStoredCharacterHeadshotCandidate(
  value: unknown,
): CharacterHeadshotCandidate | null {
  return parseStoredCharacterManagedReferenceCandidate(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function characterHeadshotProofMatchesCandidate(
  proof: CharacterHeadshotAcceptanceProof,
  candidate: CharacterHeadshotCandidate,
): boolean {
  return characterManagedReferenceProofMatchesCandidate(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    proof,
    candidate,
  );
}

export function createCharacterHeadshotCandidateAcceptance(
  input: CreateCharacterHeadshotAcceptanceInput,
): CharacterHeadshotCandidateAcceptance {
  return withHeadshotIntegrityError(() =>
    createCharacterManagedReferenceCandidateAcceptance(
      CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
      input,
    ));
}

export function parseStoredCharacterHeadshotCandidateAcceptance(
  value: unknown,
): CharacterHeadshotCandidateAcceptance | null {
  return parseStoredCharacterManagedReferenceCandidateAcceptance(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    value,
  );
}

export function parseStoredCharacterHeadshotCandidateJson(
  json: string,
): CharacterHeadshotCandidate | null {
  return parseStoredCharacterManagedReferenceCandidateJson(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    json,
  );
}

export function parseStoredCharacterHeadshotAcceptanceJson(
  json: string,
): CharacterHeadshotCandidateAcceptance | null {
  return parseStoredCharacterManagedReferenceAcceptanceJson(
    CHARACTER_HEADSHOT_MANAGED_REFERENCE_RECIPE,
    json,
  );
}
