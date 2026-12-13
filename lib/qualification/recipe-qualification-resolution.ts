import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  parseStoredRecipeQualificationRecord,
  type RecipeQualificationInputRole,
  type RecipeQualificationPromptAuthorship,
} from "@/lib/qualification/recipe-qualification-record";

export type RecipeQualificationFallback = "candidate" | "unqualified";

export type RecipeQualificationMismatchReason =
  | "record-absent"
  | "record-invalid"
  | "recipe-drift"
  | "workflow-package-drift"
  | "model-manifest-drift"
  | "declared-settings-drift"
  | "required-inputs-drift"
  | "prompt-authorship-out-of-scope"
  | "scope-constraints-drift";

export interface RecipeQualificationRuntimeFacts {
  readonly recipe: Readonly<{ id: string; version: string }>;
  readonly workflowPackage: Readonly<{
    artifactId: string;
    revisionId: string;
    rawSourceSha256: string;
    sourceGraphSha256: string;
  }>;
  readonly modelManifestSha256: string;
  readonly declaredSettingsSha256: string;
  readonly requiredInputs: readonly RecipeQualificationInputRole[];
  readonly promptAuthorship: Exclude<RecipeQualificationPromptAuthorship, "any">;
  readonly scopeConstraintsSha256: string;
}

export type RecipeQualificationResolution = Readonly<
  | {
      kind: "proven";
      qualificationId: string;
      qualificationSha256: string;
      scopeId: string;
    }
  | {
      kind: RecipeQualificationFallback;
      qualificationId: null;
      qualificationSha256: null;
      scopeId: null;
      reason: RecipeQualificationMismatchReason;
    }
>;

const SHA256 = /^[0-9a-f]{64}$/;
const MACHINE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SLOT_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;

function fallback(
  kind: RecipeQualificationFallback,
  reason: RecipeQualificationMismatchReason,
): RecipeQualificationResolution {
  return Object.freeze({
    kind,
    qualificationId: null,
    qualificationSha256: null,
    scopeId: null,
    reason,
  });
}

function validRuntimeInputs(
  value: readonly RecipeQualificationInputRole[],
): boolean {
  if (!Array.isArray(value)) return false;
  const roles = new Set<string>();
  const slots = new Set<string>();
  let previous = "";
  for (const input of value) {
    if (
      !input
      || typeof input !== "object"
      || Array.isArray(input)
      || Object.keys(input).sort().join("\u0000")
        !== ["cardinality", "mediaKind", "role", "slotId"].sort().join("\u0000")
      || !MACHINE_ID.test(input.role)
      || !MACHINE_ID.test(input.mediaKind)
      || input.cardinality !== "one"
      || !SLOT_ID.test(input.slotId)
      || roles.has(input.role)
      || slots.has(input.slotId)
      || (previous.length > 0 && previous.localeCompare(input.role) >= 0)
    ) return false;
    roles.add(input.role);
    slots.add(input.slotId);
    previous = input.role;
  }
  return true;
}

/**
 * Resolve qualification only from one stored immutable record and current
 * server-owned identities. This projects evidence; it grants no queue,
 * production, mutation, or promotion authority.
 */
export function resolveRecipeQualification(input: {
  readonly record: unknown | null;
  readonly fallback: RecipeQualificationFallback;
  readonly current: RecipeQualificationRuntimeFacts;
}): RecipeQualificationResolution {
  if (input.record === null) return fallback(input.fallback, "record-absent");
  const record = parseStoredRecipeQualificationRecord(input.record);
  if (!record) return fallback(input.fallback, "record-invalid");
  const current = input.current;
  if (
    !current
    || !MACHINE_ID.test(current.recipe.id)
    || typeof current.recipe.version !== "string"
    || current.recipe.version.trim().length === 0
  ) return fallback(input.fallback, "recipe-drift");
  if (
    current.recipe.id !== record.recipe.id
    || current.recipe.version !== record.recipe.version
  ) return fallback(input.fallback, "recipe-drift");
  if (
    current.workflowPackage.artifactId !== record.workflowPackage.artifactId
    || current.workflowPackage.revisionId !== record.workflowPackage.revisionId
    || current.workflowPackage.rawSourceSha256
      !== record.workflowPackage.rawSourceSha256
    || current.workflowPackage.sourceGraphSha256
      !== record.workflowPackage.sourceGraphSha256
  ) return fallback(input.fallback, "workflow-package-drift");
  if (
    !SHA256.test(current.modelManifestSha256)
    || current.modelManifestSha256 !== record.modelManifest.manifestSha256
  ) return fallback(input.fallback, "model-manifest-drift");
  if (
    !SHA256.test(current.declaredSettingsSha256)
    || current.declaredSettingsSha256
      !== record.declaredSettings.snapshotSha256
  ) return fallback(input.fallback, "declared-settings-drift");
  if (
    !validRuntimeInputs(current.requiredInputs)
    || stableJsonSha256(current.requiredInputs)
      !== stableJsonSha256(record.requiredInputs)
  ) return fallback(input.fallback, "required-inputs-drift");
  if (
    current.promptAuthorship !== "exact"
    && current.promptAuthorship !== "guided"
  ) return fallback(input.fallback, "prompt-authorship-out-of-scope");
  if (
    record.promptAuthorship !== "any"
    && record.promptAuthorship !== current.promptAuthorship
  ) return fallback(input.fallback, "prompt-authorship-out-of-scope");
  if (
    !SHA256.test(current.scopeConstraintsSha256)
    || current.scopeConstraintsSha256 !== record.scope.constraintsSha256
  ) return fallback(input.fallback, "scope-constraints-drift");

  return Object.freeze({
    kind: "proven",
    qualificationId: record.qualificationId,
    qualificationSha256: record.qualificationSha256,
    scopeId: record.scope.id,
  });
}
