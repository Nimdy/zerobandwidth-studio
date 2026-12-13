import "server-only";

import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { snapshotWorkflowModelDependencyManifest } from "@/lib/comfy/workflow-model-dependencies";
import type { WorkflowModelDependencyManifest } from "@/lib/comfy/workflow-catalog-types";
import type { WorkflowPackageBinding } from "@/lib/comfy/workflow-package-server";
import type { JsonValue } from "@/lib/receipts/types";

export const WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION = 1 as const;
export const WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION = 2 as const;

export type WorkflowPackageEngine = "z-image" | "qwen-image-edit" | "ltx";

/**
 * The terminal-intent kind (`result.workflowPackageTerminalIntent.kind`) of a
 * Run the residency guardian refused to load: it failed before anything was
 * submitted, and nothing re-admits it. Recorded since 2026-09-26; a Run
 * refused before then reads `runtime-failure`.
 */
export const WORKFLOW_PACKAGE_GUARDIAN_REFUSED_KIND = "guardian-refused" as const;

/** The kind the worker gives an accepted prompt ComfyUI no longer holds (a ComfyUI restart loses every prompt it had accepted). */
export const WORKFLOW_PACKAGE_EXECUTION_LOST_KIND = "execution-lost" as const;

/** The kind of a settled Run's terminal intent, or null when it has none (it succeeded, or it is still running). */
export function workflowPackageTerminalKind(result: Readonly<Record<string, unknown>> | null | undefined): string | null {
  const intent = result?.workflowPackageTerminalIntent;
  if (!intent || typeof intent !== "object" || Array.isArray(intent)) return null;
  const kind = (intent as { kind?: unknown }).kind;
  return typeof kind === "string" && kind.trim() ? kind : null;
}

export interface WorkflowPackageResourceSnapshot {
  readonly type: string;
  readonly id: string;
  readonly sourceSnapshot: { readonly [key: string]: JsonValue };
  readonly sourceSha256: string;
}

export interface WorkflowPackageRecipeIdentity {
  readonly id: string;
  readonly version: string;
}

export interface WorkflowPackageOutputContract {
  readonly role: string;
  readonly mediaKind: string;
  readonly cardinality: "one";
}

interface WorkflowPackageJobPayloadBase {
  readonly evidenceEpoch: string;
  readonly resource: WorkflowPackageResourceSnapshot;
  /** User-authored request facts, before any Recipe binding policy. */
  readonly intent: { readonly [key: string]: JsonValue };
  readonly recipe: WorkflowPackageRecipeIdentity;
  readonly package: {
    readonly artifactId: string;
    readonly expectedRevisionId: string;
  };
  readonly bindings: readonly WorkflowPackageBinding[];
  readonly engine: WorkflowPackageEngine;
  readonly output: WorkflowPackageOutputContract;
}

/** Exact legacy payload. Its root shape is frozen at contract version 1. */
export interface WorkflowPackageJobPayloadV1
  extends WorkflowPackageJobPayloadBase {
  readonly contractVersion: typeof WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION;
}

/** Model-bound payload whose immutable authority includes exact local bytes. */
export interface WorkflowPackageModelBoundJobPayloadV2
  extends WorkflowPackageJobPayloadBase {
  readonly contractVersion: typeof WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION;
  readonly modelManifest: WorkflowModelDependencyManifest;
}

/** Immutable payload persisted before a generic package Run becomes claimable. */
export type WorkflowPackageJobPayload =
  | WorkflowPackageJobPayloadV1
  | WorkflowPackageModelBoundJobPayloadV2;

const SHA256 = /^[a-f0-9]{64}$/;
const MACHINE_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SLOT_ID = /^[A-Za-z][A-Za-z0-9_-]*$/;

const ROOT_KEYS_V1 = [
  "contractVersion",
  "evidenceEpoch",
  "resource",
  "intent",
  "recipe",
  "package",
  "bindings",
  "engine",
  "output",
] as const;
const ROOT_KEYS_V2 = [...ROOT_KEYS_V1, "modelManifest"] as const;
const RESOURCE_KEYS = ["type", "id", "sourceSnapshot", "sourceSha256"] as const;
const RECIPE_KEYS = ["id", "version"] as const;
const PACKAGE_KEYS = ["artifactId", "expectedRevisionId"] as const;
const BINDING_KEYS = ["slotId", "value"] as const;
const OUTPUT_KEYS = ["role", "mediaKind", "cardinality"] as const;

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function assertExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
  label: string,
): void {
  const expectedSet = new Set(expected);
  const unexpected = Object.keys(value).filter((key) => !expectedSet.has(key));
  const missing = expected.filter((key) => !Object.hasOwn(value, key));
  if (unexpected.length === 0 && missing.length === 0) return;

  const differences = [
    ...(missing.length > 0 ? [`missing ${missing.join(", ")}`] : []),
    ...(unexpected.length > 0 ? [`unexpected ${unexpected.join(", ")}`] : []),
  ];
  throw new Error(
    `${label} must contain exactly ${expected.join(", ")} (${differences.join("; ")}).`,
  );
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${label} must be a non-empty string.`);
  }
  return value;
}

function machineId(value: unknown, label: string): string {
  const result = text(value, label);
  if (!MACHINE_ID.test(result)) {
    throw new Error(`${label} must be a lowercase hyphenated machine id.`);
  }
  return result;
}

function slotId(value: unknown, label: string): string {
  const result = text(value, label);
  if (!SLOT_ID.test(result)) {
    throw new Error(`${label} must be a declared slot id.`);
  }
  return result;
}

/** Parse one receipt-bound payload without consulting mutable current state. */
export function parseWorkflowPackageJobPayload(
  value: unknown,
): WorkflowPackageJobPayload {
  let snapshot: Record<string, unknown>;
  try {
    snapshot = structuredClone(value) as Record<string, unknown>;
    stableJsonSha256(snapshot);
  } catch (error) {
    throw new Error("Workflow Package job payload must be detached plain JSON.", {
      cause: error,
    });
  }
  const root = object(snapshot);
  if (
    !root
    || (
      root.contractVersion !== WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION
      && root.contractVersion !== WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    )
  ) {
    throw new Error(
      `Workflow Package job payload contractVersion must be ${WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION} or ${WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION}.`,
    );
  }
  const contractVersion = root.contractVersion;
  assertExactKeys(
    root,
    contractVersion === WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION
      ? ROOT_KEYS_V1
      : ROOT_KEYS_V2,
    "Workflow Package job payload",
  );
  const modelManifest = contractVersion === WORKFLOW_PACKAGE_MODEL_BOUND_JOB_CONTRACT_VERSION
    ? snapshotWorkflowModelDependencyManifest(root.modelManifest)
    : null;
  const evidenceEpoch = text(root.evidenceEpoch, "evidenceEpoch");
  const resource = object(root.resource);
  if (!resource) throw new Error("Workflow Package resource must be an object.");
  assertExactKeys(resource, RESOURCE_KEYS, "Workflow Package resource");
  const resourceType = machineId(resource.type, "resource.type");
  const resourceId = text(resource.id, "resource.id");
  const sourceSnapshot = object(resource.sourceSnapshot);
  if (!sourceSnapshot) {
    throw new Error("Workflow Package resource.sourceSnapshot must be an object.");
  }
  const sourceSha256 = text(resource.sourceSha256, "resource.sourceSha256");
  if (!SHA256.test(sourceSha256)) {
    throw new Error("Workflow Package resource.sourceSha256 must be a full SHA-256.");
  }

  const intent = object(root.intent);
  if (!intent) throw new Error("Workflow Package intent must be an object.");
  const recipe = object(root.recipe);
  if (!recipe) throw new Error("Workflow Package recipe must be an object.");
  assertExactKeys(recipe, RECIPE_KEYS, "Workflow Package recipe");
  const recipeId = machineId(recipe.id, "recipe.id");
  const recipeVersion = text(recipe.version, "recipe.version");

  const packageValue = object(root.package);
  if (!packageValue) throw new Error("Workflow Package identity must be an object.");
  assertExactKeys(packageValue, PACKAGE_KEYS, "Workflow Package identity");
  const artifactId = machineId(packageValue.artifactId, "package.artifactId");
  const expectedRevisionId = text(
    packageValue.expectedRevisionId,
    "package.expectedRevisionId",
  );
  if (!expectedRevisionId.startsWith(`${artifactId}@sha256:`)) {
    throw new Error(
      "Workflow Package expected revision must bind the declared artifact id to a SHA-256.",
    );
  }
  const revisionSha256 = expectedRevisionId.slice(`${artifactId}@sha256:`.length);
  if (!SHA256.test(revisionSha256)) {
    throw new Error("Workflow Package expected revision SHA-256 is malformed.");
  }

  if (!Array.isArray(root.bindings)) {
    throw new Error("Workflow Package bindings must be an array.");
  }
  const bindings: WorkflowPackageBinding[] = [];
  const slotIds = new Set<string>();
  for (const [index, candidate] of root.bindings.entries()) {
    const binding = object(candidate);
    if (!binding) {
      throw new Error(`Workflow Package binding ${index} is malformed.`);
    }
    assertExactKeys(binding, BINDING_KEYS, `Workflow Package binding ${index}`);
    const bindingSlotId = slotId(binding.slotId, `bindings[${index}].slotId`);
    if (slotIds.has(bindingSlotId)) {
      throw new Error(`Workflow Package binding ${bindingSlotId} is duplicated.`);
    }
    slotIds.add(bindingSlotId);
    bindings.push({ slotId: bindingSlotId, value: binding.value });
  }

  if (
    root.engine !== "z-image"
    && root.engine !== "qwen-image-edit"
    && root.engine !== "ltx"
  ) {
    throw new Error("Workflow Package engine is unsupported.");
  }
  const engine = root.engine;
  const output = object(root.output);
  if (!output) throw new Error("Workflow Package output contract must be an object.");
  assertExactKeys(output, OUTPUT_KEYS, "Workflow Package output contract");
  const outputRole = machineId(output.role, "output.role");
  const mediaKind = machineId(output.mediaKind, "output.mediaKind");
  if (output.cardinality !== "one") {
    throw new Error("Workflow Package output cardinality must be one.");
  }

  const parsed: WorkflowPackageJobPayloadBase = {
    evidenceEpoch,
    resource: {
      type: resourceType,
      id: resourceId,
      sourceSnapshot: sourceSnapshot as { [key: string]: JsonValue },
      sourceSha256,
    },
    intent: intent as { [key: string]: JsonValue },
    recipe: { id: recipeId, version: recipeVersion },
    package: { artifactId, expectedRevisionId },
    bindings,
    engine,
    output: {
      role: outputRole,
      mediaKind,
      cardinality: "one",
    },
  };
  return contractVersion === WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION
    ? { contractVersion, ...parsed }
    : { contractVersion, ...parsed, modelManifest: modelManifest! };
}

/**
 * Require the immutable Run payload and the compiler-issued snapshot to name
 * exactly the same local model bytes. Legacy v1 Runs can execute only
 * compilations that do not own a model manifest.
 */
export function assertWorkflowPackageJobPayloadMatchesCompilationModelManifest(
  payload: WorkflowPackageJobPayload,
  compilation: { readonly modelManifest?: WorkflowModelDependencyManifest },
): WorkflowModelDependencyManifest | null {
  if (payload.contractVersion === WORKFLOW_PACKAGE_JOB_CONTRACT_VERSION) {
    if (compilation.modelManifest !== undefined) {
      throw new Error(
        "Legacy Workflow Package job payload version 1 cannot execute a compilation that owns a model manifest.",
      );
    }
    return null;
  }
  if (compilation.modelManifest === undefined) {
    throw new Error(
      "Model-bound Workflow Package job payload requires its compilation to own a model manifest.",
    );
  }
  const compilationManifest = snapshotWorkflowModelDependencyManifest(
    compilation.modelManifest,
  );
  if (
    stableJsonSha256(payload.modelManifest)
    !== stableJsonSha256(compilationManifest)
  ) {
    throw new Error(
      "Workflow Package job payload model manifest differs from compiler authority.",
    );
  }
  return payload.modelManifest;
}

/** The row's indexed resource identity must agree with its immutable payload. */
export function assertWorkflowPackageJobResourceIdentity(
  payload: WorkflowPackageJobPayload,
  row: { resourceType: string | null; resourceId: string | null },
): void {
  if (
    row.resourceType !== payload.resource.type
    || row.resourceId !== payload.resource.id
  ) {
    throw new Error(
      "Workflow Package Run resource columns disagree with its immutable payload.",
    );
  }
}
