import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import {
  parseWorkflowModelDependencyManifest,
  snapshotWorkflowModelDependencyManifest,
} from "@/lib/comfy/workflow-model-dependencies";
import type { WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import type { JsonValue } from "@/lib/receipts/types";

/**
 * Immutable promotion evidence for one exact Recipe revision and one named
 * scope. This record does not infer adequacy from a Run count or model family;
 * the named policy/criteria and receipt-bound human evidence define the claim.
 */
export const RECIPE_QUALIFICATION_RECORD_VERSION = 1 as const;
export const RECIPE_QUALIFICATION_POLICY_ID =
  "recipe-qualification-policy" as const;
export const RECIPE_QUALIFICATION_POLICY_VERSION = "1" as const;

export type RecipeQualificationPromptAuthorship =
  | "any"
  | "exact"
  | "guided";

export interface RecipeQualificationScope {
  readonly id: string;
  readonly statement: string;
  readonly constraints: Readonly<Record<string, JsonValue>>;
  readonly constraintsSha256: string;
  readonly limitations: readonly string[];
}

export interface RecipeQualificationInputRole {
  readonly role: string;
  readonly mediaKind: string;
  readonly cardinality: "one";
  readonly slotId: string;
}

export interface RecipeQualificationCriterion {
  readonly id: string;
  readonly version: string;
  readonly statement: string;
}

export interface RecipeQualificationRunEvidence {
  readonly runId: string;
  readonly intentEventId: string;
  readonly workflowPackageEventId: string;
  readonly declaredBindingsEventId: string;
  readonly submittedGraphEventId: string;
  readonly executedGraphEventId: string;
  readonly outputArtifactEventId: string;
  readonly outputArtifactSha256: string;
  readonly measurementsEventId: string | null;
  readonly measurementSetSha256: string | null;
  readonly instrumentManifestSha256: string | null;
  readonly humanVerdictEventId: string;
  readonly humanVerdictPayloadSha256: string;
  readonly verdict: "pass";
  readonly disposition: "approved";
}

export interface RecipeQualificationRecordMaterial {
  readonly version: typeof RECIPE_QUALIFICATION_RECORD_VERSION;
  readonly qualification: "proven";
  readonly policy: Readonly<{
    id: typeof RECIPE_QUALIFICATION_POLICY_ID;
    version: typeof RECIPE_QUALIFICATION_POLICY_VERSION;
  }>;
  readonly scope: RecipeQualificationScope;
  readonly evidenceEpoch: string;
  readonly recipe: Readonly<{
    id: string;
    version: string;
  }>;
  readonly workflowPackage: Readonly<{
    artifactId: string;
    revisionId: string;
    rawSourceSha256: string;
    sourceGraphSha256: string;
  }>;
  readonly modelManifest: WorkflowModelDependencyManifest;
  readonly declaredSettings: Readonly<{
    snapshot: Readonly<Record<string, JsonValue>>;
    snapshotSha256: string;
  }>;
  readonly requiredInputs: readonly RecipeQualificationInputRole[];
  readonly promptAuthorship: RecipeQualificationPromptAuthorship;
  readonly qualifyingDiscipline: "experiment";
  readonly evidenceCriteria: readonly RecipeQualificationCriterion[];
  readonly qualifyingRuns: readonly RecipeQualificationRunEvidence[];
  readonly issuedBy: string;
  readonly issuedAt: string;
}

export interface RecipeQualificationRecord
  extends RecipeQualificationRecordMaterial {
  readonly qualificationSha256: string;
  readonly qualificationId: string;
}

export type CreateRecipeQualificationRecordInput = Omit<
  RecipeQualificationRecordMaterial,
  "version" | "qualification" | "policy" | "qualifyingDiscipline"
>;

export class RecipeQualificationRecordIntegrityError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "RecipeQualificationRecordIntegrityError";
  }
}

const SHA256 = /^[0-9a-f]{64}$/;
const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MACHINE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SLOT_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;
const CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const MATERIAL_KEYS = Object.freeze([
  "version",
  "qualification",
  "policy",
  "scope",
  "evidenceEpoch",
  "recipe",
  "workflowPackage",
  "modelManifest",
  "declaredSettings",
  "requiredInputs",
  "promptAuthorship",
  "qualifyingDiscipline",
  "evidenceCriteria",
  "qualifyingRuns",
  "issuedBy",
  "issuedAt",
] as const);

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function exactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const canonical = [...expected].sort();
  return actual.length === canonical.length
    && actual.every((key, index) => key === canonical[index]);
}

function text(value: unknown, maxLength = 2_000): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && value === value.trim()
    && !CONTROL_CHARACTER.test(value);
}

function timestamp(value: unknown): value is string {
  if (!text(value, 100)) return false;
  const millis = Date.parse(value);
  return Number.isFinite(millis) && new Date(millis).toISOString() === value;
}

function jsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(jsonValue);
  const object = record(value);
  return !!object && Object.values(object).every(jsonValue);
}

function cloneJson<T extends JsonValue>(value: T): T {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((entry) => cloneJson(entry))) as T;
  }
  const object = record(value);
  if (object) {
    return Object.freeze(Object.fromEntries(
      Object.entries(object).map(([key, entry]) => [key, cloneJson(entry as JsonValue)]),
    )) as T;
  }
  return value;
}

function canonicalStringList(value: unknown, allowEmpty: boolean): readonly string[] | null {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) return null;
  if (!value.every((entry) => text(entry, 2_000))) return null;
  if (new Set(value).size !== value.length) return null;
  if (value.some((entry, index) => index > 0 && value[index - 1].localeCompare(entry) >= 0)) {
    return null;
  }
  return Object.freeze([...value]);
}

function parseScope(value: unknown): RecipeQualificationScope | null {
  const scope = record(value);
  const constraints = record(scope?.constraints);
  const limitations = canonicalStringList(scope?.limitations, true);
  if (
    !scope
    || !exactKeys(scope, [
      "id",
      "statement",
      "constraints",
      "constraintsSha256",
      "limitations",
    ])
    || !text(scope.id, 512)
    || !text(scope.statement, 4_000)
    || !constraints
    || !jsonValue(constraints)
    || typeof scope.constraintsSha256 !== "string"
    || !SHA256.test(scope.constraintsSha256)
    || stableJsonSha256(constraints) !== scope.constraintsSha256
    || !limitations
  ) return null;
  return Object.freeze({
    id: scope.id,
    statement: scope.statement,
    constraints: cloneJson(constraints as Record<string, JsonValue>),
    constraintsSha256: scope.constraintsSha256,
    limitations,
  });
}

function parseRequiredInputs(value: unknown): readonly RecipeQualificationInputRole[] | null {
  if (!Array.isArray(value)) return null;
  const inputs: RecipeQualificationInputRole[] = [];
  for (const raw of value) {
    const input = record(raw);
    if (
      !input
      || !exactKeys(input, ["role", "mediaKind", "cardinality", "slotId"])
      || typeof input.role !== "string"
      || !MACHINE_ID.test(input.role)
      || typeof input.mediaKind !== "string"
      || !MACHINE_ID.test(input.mediaKind)
      || input.cardinality !== "one"
      || typeof input.slotId !== "string"
      || !SLOT_ID.test(input.slotId)
    ) return null;
    inputs.push(Object.freeze({
      role: input.role,
      mediaKind: input.mediaKind,
      cardinality: "one",
      slotId: input.slotId,
    }));
  }
  const sorted = [...inputs].sort((left, right) => left.role.localeCompare(right.role));
  if (
    new Set(inputs.map((input) => input.role)).size !== inputs.length
    || new Set(inputs.map((input) => input.slotId)).size !== inputs.length
    || inputs.some((input, index) => input.role !== sorted[index].role)
  ) return null;
  return Object.freeze(inputs);
}

function parseCriteria(value: unknown): readonly RecipeQualificationCriterion[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const criteria: RecipeQualificationCriterion[] = [];
  for (const raw of value) {
    const criterion = record(raw);
    if (
      !criterion
      || !exactKeys(criterion, ["id", "version", "statement"])
      || typeof criterion.id !== "string"
      || !MACHINE_ID.test(criterion.id)
      || !text(criterion.version, 64)
      || !text(criterion.statement, 4_000)
    ) return null;
    criteria.push(Object.freeze({
      id: criterion.id,
      version: criterion.version,
      statement: criterion.statement,
    }));
  }
  const sorted = [...criteria].sort((left, right) => left.id.localeCompare(right.id));
  if (
    new Set(criteria.map((criterion) => criterion.id)).size !== criteria.length
    || criteria.some((criterion, index) => criterion.id !== sorted[index].id)
  ) return null;
  return Object.freeze(criteria);
}

function parseRunEvidence(value: unknown): RecipeQualificationRunEvidence | null {
  const run = record(value);
  if (
    !run
    || !exactKeys(run, [
      "runId",
      "intentEventId",
      "workflowPackageEventId",
      "declaredBindingsEventId",
      "submittedGraphEventId",
      "executedGraphEventId",
      "outputArtifactEventId",
      "outputArtifactSha256",
      "measurementsEventId",
      "measurementSetSha256",
      "instrumentManifestSha256",
      "humanVerdictEventId",
      "humanVerdictPayloadSha256",
      "verdict",
      "disposition",
    ])
    || typeof run.runId !== "string"
    || !UUID_V4.test(run.runId)
    || ![
      run.intentEventId,
      run.workflowPackageEventId,
      run.declaredBindingsEventId,
      run.submittedGraphEventId,
      run.executedGraphEventId,
      run.outputArtifactEventId,
      run.outputArtifactSha256,
      run.humanVerdictEventId,
      run.humanVerdictPayloadSha256,
    ].every((digest) => typeof digest === "string" && SHA256.test(digest))
    || run.verdict !== "pass"
    || run.disposition !== "approved"
  ) return null;
  const measurementValues = [
    run.measurementsEventId,
    run.measurementSetSha256,
    run.instrumentManifestSha256,
  ];
  const allNull = measurementValues.every((entry) => entry === null);
  const allSha = measurementValues.every(
    (entry) => typeof entry === "string" && SHA256.test(entry),
  );
  if (!allNull && !allSha) return null;
  return Object.freeze({
    runId: run.runId,
    intentEventId: run.intentEventId as string,
    workflowPackageEventId: run.workflowPackageEventId as string,
    declaredBindingsEventId: run.declaredBindingsEventId as string,
    submittedGraphEventId: run.submittedGraphEventId as string,
    executedGraphEventId: run.executedGraphEventId as string,
    outputArtifactEventId: run.outputArtifactEventId as string,
    outputArtifactSha256: run.outputArtifactSha256 as string,
    measurementsEventId: run.measurementsEventId as string | null,
    measurementSetSha256: run.measurementSetSha256 as string | null,
    instrumentManifestSha256: run.instrumentManifestSha256 as string | null,
    humanVerdictEventId: run.humanVerdictEventId as string,
    humanVerdictPayloadSha256: run.humanVerdictPayloadSha256 as string,
    verdict: "pass",
    disposition: "approved",
  });
}

function parseRuns(value: unknown): readonly RecipeQualificationRunEvidence[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const runs = value.map(parseRunEvidence);
  if (runs.some((run) => run === null)) return null;
  const exact = runs as RecipeQualificationRunEvidence[];
  const sorted = [...exact].sort((left, right) => left.runId.localeCompare(right.runId));
  if (
    new Set(exact.map((run) => run.runId)).size !== exact.length
    || exact.some((run, index) => run.runId !== sorted[index].runId)
  ) return null;
  return Object.freeze(exact);
}

function parseMaterial(value: unknown): RecipeQualificationRecordMaterial | null {
  const material = record(value);
  const policy = record(material?.policy);
  const recipe = record(material?.recipe);
  const workflowPackage = record(material?.workflowPackage);
  const settings = record(material?.declaredSettings);
  const settingsSnapshot = record(settings?.snapshot);
  const scope = parseScope(material?.scope);
  const requiredInputs = parseRequiredInputs(material?.requiredInputs);
  const evidenceCriteria = parseCriteria(material?.evidenceCriteria);
  const qualifyingRuns = parseRuns(material?.qualifyingRuns);
  const modelManifest = parseWorkflowModelDependencyManifest(material?.modelManifest);
  if (
    !material
    || !exactKeys(material, MATERIAL_KEYS)
    || material.version !== RECIPE_QUALIFICATION_RECORD_VERSION
    || material.qualification !== "proven"
    || !policy
    || !exactKeys(policy, ["id", "version"])
    || policy.id !== RECIPE_QUALIFICATION_POLICY_ID
    || policy.version !== RECIPE_QUALIFICATION_POLICY_VERSION
    || !scope
    || !text(material.evidenceEpoch, 512)
    || !recipe
    || !exactKeys(recipe, ["id", "version"])
    || typeof recipe.id !== "string"
    || !MACHINE_ID.test(recipe.id)
    || !text(recipe.version, 64)
    || !workflowPackage
    || !exactKeys(workflowPackage, [
      "artifactId",
      "revisionId",
      "rawSourceSha256",
      "sourceGraphSha256",
    ])
    || typeof workflowPackage.artifactId !== "string"
    || !MACHINE_ID.test(workflowPackage.artifactId)
    || workflowPackage.revisionId
      !== `${workflowPackage.artifactId}@sha256:${workflowPackage.rawSourceSha256}`
    || typeof workflowPackage.rawSourceSha256 !== "string"
    || !SHA256.test(workflowPackage.rawSourceSha256)
    || typeof workflowPackage.sourceGraphSha256 !== "string"
    || !SHA256.test(workflowPackage.sourceGraphSha256)
    || !modelManifest
    || !settings
    || !exactKeys(settings, ["snapshot", "snapshotSha256"])
    || !settingsSnapshot
    || !jsonValue(settingsSnapshot)
    || typeof settings.snapshotSha256 !== "string"
    || !SHA256.test(settings.snapshotSha256)
    || stableJsonSha256(settingsSnapshot) !== settings.snapshotSha256
    || !requiredInputs
    || !["any", "exact", "guided"].includes(material.promptAuthorship as string)
    || material.qualifyingDiscipline !== "experiment"
    || !evidenceCriteria
    || !qualifyingRuns
    || !text(material.issuedBy, 200)
    || !timestamp(material.issuedAt)
  ) return null;

  return Object.freeze({
    version: RECIPE_QUALIFICATION_RECORD_VERSION,
    qualification: "proven",
    policy: Object.freeze({
      id: RECIPE_QUALIFICATION_POLICY_ID,
      version: RECIPE_QUALIFICATION_POLICY_VERSION,
    }),
    scope,
    evidenceEpoch: material.evidenceEpoch,
    recipe: Object.freeze({ id: recipe.id, version: recipe.version }),
    workflowPackage: Object.freeze({
      artifactId: workflowPackage.artifactId,
      revisionId: workflowPackage.revisionId as string,
      rawSourceSha256: workflowPackage.rawSourceSha256 as string,
      sourceGraphSha256: workflowPackage.sourceGraphSha256,
    }),
    modelManifest: snapshotWorkflowModelDependencyManifest(modelManifest),
    declaredSettings: Object.freeze({
      snapshot: cloneJson(settingsSnapshot as Record<string, JsonValue>),
      snapshotSha256: settings.snapshotSha256,
    }),
    requiredInputs,
    promptAuthorship: material.promptAuthorship as RecipeQualificationPromptAuthorship,
    qualifyingDiscipline: "experiment",
    evidenceCriteria,
    qualifyingRuns,
    issuedBy: material.issuedBy,
    issuedAt: material.issuedAt,
  });
}

export function createRecipeQualificationRecord(
  input: CreateRecipeQualificationRecordInput,
): RecipeQualificationRecord {
  const material = parseMaterial({
    version: RECIPE_QUALIFICATION_RECORD_VERSION,
    policy: {
      id: RECIPE_QUALIFICATION_POLICY_ID,
      version: RECIPE_QUALIFICATION_POLICY_VERSION,
    },
    ...input,
    qualification: "proven",
    qualifyingDiscipline: "experiment",
  });
  if (!material) {
    throw new RecipeQualificationRecordIntegrityError(
      "Recipe Qualification Record material is malformed, noncanonical, or incomplete.",
    );
  }
  const qualificationSha256 = stableJsonSha256(material);
  return Object.freeze({
    ...material,
    qualificationSha256,
    qualificationId: `recipe-qualification@sha256:${qualificationSha256}`,
  });
}

export function parseStoredRecipeQualificationRecord(
  value: unknown,
): RecipeQualificationRecord | null {
  const candidate = record(value);
  if (
    !candidate
    || !exactKeys(candidate, [
      ...MATERIAL_KEYS,
      "qualificationSha256",
      "qualificationId",
    ])
    || typeof candidate.qualificationSha256 !== "string"
    || !SHA256.test(candidate.qualificationSha256)
    || candidate.qualificationId
      !== `recipe-qualification@sha256:${candidate.qualificationSha256}`
  ) return null;
  const {
    qualificationSha256,
    qualificationId: _qualificationId,
    ...rawMaterial
  } = candidate;
  const material = parseMaterial(rawMaterial);
  if (!material || stableJsonSha256(material) !== qualificationSha256) return null;
  return Object.freeze({
    ...material,
    qualificationSha256,
    qualificationId: `recipe-qualification@sha256:${qualificationSha256}`,
  });
}

export function parseStoredRecipeQualificationRecordJson(
  value: string,
): RecipeQualificationRecord | null {
  if (typeof value !== "string") return null;
  try {
    return parseStoredRecipeQualificationRecord(JSON.parse(value) as unknown);
  } catch {
    return null;
  }
}
