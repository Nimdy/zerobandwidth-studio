import "server-only";

import {
  QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
  QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
  QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
} from "@/lib/comfy/qwen-image-edit-2511-official-full";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  listRecipeQualificationRecords,
} from "@/lib/qualification/recipe-qualification-store";
import {
  resolveRecipeQualification,
  type RecipeQualificationFallback,
  type RecipeQualificationResolution,
} from "@/lib/qualification/recipe-qualification-resolution";
import type { RecipeQualificationRecord } from "@/lib/qualification/recipe-qualification-record";
import {
  characterManagedReferenceRecipeIsLive,
  type CharacterManagedReferenceRecipe,
} from "@/lib/projects/character-managed-reference-recipe";

export interface CharacterManagedReferenceQualificationFacts {
  readonly sourceArtifactSha256: string;
}

const SHA256 = /^[0-9a-f]{64}$/;

function exactDefinition<TDefinition extends CharacterManagedReferenceRecipe>(
  definition: TDefinition,
): TDefinition {
  if (!characterManagedReferenceRecipeIsLive(definition)) {
    throw new Error(
      "Managed Reference qualification requires an exact closed-registry Recipe definition.",
    );
  }
  return definition;
}

export function characterManagedReferenceQualificationScopeConstraints(
  definition: CharacterManagedReferenceRecipe,
  facts: CharacterManagedReferenceQualificationFacts,
): Readonly<{
  exactPromptSha256: string;
  seed: number;
  sourceArtifactSha256: string;
}> {
  exactDefinition(definition);
  if (!SHA256.test(facts.sourceArtifactSha256)) {
    throw new Error(
      "Managed Reference qualification requires an exact Source Artifact SHA-256.",
    );
  }
  return Object.freeze({
    exactPromptSha256: definition.exactPromptSha256,
    seed: definition.seed,
    sourceArtifactSha256: facts.sourceArtifactSha256,
  });
}

export function characterManagedReferenceQualificationDeclaredSettings(
  definition: CharacterManagedReferenceRecipe,
): Readonly<{
  exactPromptSha256: string;
  outputRole: "generated-image";
  seed: number;
}> {
  exactDefinition(definition);
  return Object.freeze({
    exactPromptSha256: definition.exactPromptSha256,
    outputRole: definition.artifacts.output.role,
    seed: definition.seed,
  });
}

/**
 * Resolve one exact Managed Reference execution context from immutable records.
 * This projection grants no Run, queue, mutation, or promotion authority.
 */
export function resolveCharacterManagedReferenceQualificationFromRecords(input: {
  readonly definition: CharacterManagedReferenceRecipe;
  readonly sourceArtifactSha256: string;
  readonly records: readonly RecipeQualificationRecord[];
  readonly fallback?: RecipeQualificationFallback;
}): RecipeQualificationResolution {
  const definition = exactDefinition(input.definition);
  const scopeConstraints = characterManagedReferenceQualificationScopeConstraints(
    definition,
    { sourceArtifactSha256: input.sourceArtifactSha256 },
  );
  const settings = characterManagedReferenceQualificationDeclaredSettings(
    definition,
  );
  const current = Object.freeze({
    recipe: definition.recipe,
    workflowPackage: Object.freeze({
      artifactId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_ID,
      revisionId: QWEN_IMAGE_EDIT_2511_FULL_PACKAGE_REVISION,
      rawSourceSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_SHA256,
      sourceGraphSha256: QWEN_IMAGE_EDIT_2511_FULL_SOURCE_GRAPH_SHA256,
    }),
    modelManifestSha256: QWEN_IMAGE_EDIT_2511_FULL_MODEL_MANIFEST_SHA256,
    declaredSettingsSha256: stableJsonSha256(settings),
    requiredInputs: Object.freeze([
      Object.freeze({
        role: definition.artifacts.input.role,
        mediaKind: definition.artifacts.input.mediaKind,
        cardinality: definition.artifacts.input.cardinality,
        slotId: "referenceImage",
      }),
    ]),
    promptAuthorship: "guided" as const,
    scopeConstraintsSha256: stableJsonSha256(scopeConstraints),
  });
  const records = [...input.records].sort((left, right) =>
    left.qualificationId.localeCompare(right.qualificationId));
  let firstMismatch: RecipeQualificationResolution | null = null;
  for (const record of records) {
    const resolution = resolveRecipeQualification({
      record,
      fallback: input.fallback ?? "candidate",
      current,
    });
    if (resolution.kind === "proven") return resolution;
    firstMismatch ??= resolution;
  }
  if (firstMismatch) return firstMismatch;
  return resolveRecipeQualification({
    record: null,
    fallback: input.fallback ?? "candidate",
    current,
  });
}

/** Pure durable read plus fail-closed applicability projection. */
export function resolveCharacterManagedReferenceQualification(input: {
  readonly definition: CharacterManagedReferenceRecipe;
  readonly sourceArtifactSha256: string;
  readonly fallback?: RecipeQualificationFallback;
}): RecipeQualificationResolution {
  const definition = exactDefinition(input.definition);
  return resolveCharacterManagedReferenceQualificationFromRecords({
    ...input,
    definition,
    records: listRecipeQualificationRecords(
      definition.recipe.id,
      definition.recipe.version,
    ),
  });
}
