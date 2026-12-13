import "server-only";

import {
  readWorkflowCatalogSource,
  type WorkflowCatalogReadOptions,
} from "./workflow-catalog";
import {
  compileGuardedTemplate,
  stableJsonSha256,
  type GuardedTemplateCompilation,
  type TemplateSlot,
} from "./template-parity";
import { snapshotWorkflowModelDependencyManifest } from "./workflow-model-dependencies";
import {
  WorkflowAdapterOverlayError,
  assertCompiledModelManifest,
  composeAdapterModelManifest,
  type WorkflowAdapterResolver,
} from "./workflow-adapter-overlay";
import type {
  WorkflowAdapterSlot,
  WorkflowDeclaredArtifact,
  WorkflowDeclaredSlot,
  WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";

export interface WorkflowPackageBinding {
  readonly slotId: string;
  readonly value: unknown;
}

export interface WorkflowPackageCompileRequest {
  readonly artifactId: string;
  /** Hash-qualified catalog revision selected by the caller. */
  readonly expectedRevisionId: string;
  /** One binding for every Declared Slot; order is irrelevant. */
  readonly bindings: readonly WorkflowPackageBinding[];
}

export interface WorkflowPackageCompilation
  extends GuardedTemplateCompilation<Record<string, unknown>> {
  readonly artifactId: string;
  readonly revisionId: string;
  readonly declaredArtifacts: readonly WorkflowDeclaredArtifact[];
  /** Present only when the catalog revision owns exact local model bytes. */
  readonly modelManifest?: WorkflowModelDependencyManifest;
  /**
   * Present only for a package that declares adapter slots: the nodes whose
   * rows compile composed onto the catalog's manifest, so every reader of this
   * compilation checks the manifest as compile did (assertCompiledModelManifest).
   */
  readonly adapterSlots?: readonly WorkflowAdapterSlot[];
  /** Exact parsed catalog source used by the final queue parity guard. */
  readonly sourceWorkflow: Record<string, unknown>;
}

export type WorkflowPackageCompilationAuthorityErrorCode =
  | "unissued-compilation"
  | "compilation-drift";

export class WorkflowPackageCompilationAuthorityError extends Error {
  readonly code: WorkflowPackageCompilationAuthorityErrorCode;

  constructor(
    code: WorkflowPackageCompilationAuthorityErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "WorkflowPackageCompilationAuthorityError";
    this.code = code;
  }
}

interface WorkflowPackageCompilationAuthority {
  readonly contentSha256: string;
  readonly snapshot: WorkflowPackageCompilation;
}

const COMPILATION_AUTHORITY_KEY = "__zerobandwidthWorkflowPackageCompilationAuthorityV1";

function compilationAuthorityStore(): WeakMap<object, WorkflowPackageCompilationAuthority> {
  const global = globalThis as typeof globalThis & {
    [COMPILATION_AUTHORITY_KEY]?: WeakMap<object, WorkflowPackageCompilationAuthority>;
  };
  global[COMPILATION_AUTHORITY_KEY] ??= new WeakMap();
  return global[COMPILATION_AUTHORITY_KEY];
}

function detachedCompilationSnapshot(value: unknown): WorkflowPackageCompilation {
  const snapshot = structuredClone(value) as WorkflowPackageCompilation;
  stableJsonSha256(snapshot);
  return snapshot;
}

function issueWorkflowPackageCompilation(
  compilation: WorkflowPackageCompilation,
): WorkflowPackageCompilation {
  const snapshot = detachedCompilationSnapshot(compilation);
  compilationAuthorityStore().set(compilation, {
    contentSha256: stableJsonSha256(snapshot),
    snapshot,
  });
  return compilation;
}

/**
 * Return detached evidence only for the exact, unchanged object issued by this
 * compiler. Structural clones are not compiler authority. The global WeakMap
 * preserves this in-process capability across development HMR module copies;
 * a process boundary deliberately requires recompilation from the catalog.
 */
export function snapshotIssuedWorkflowPackageCompilation(
  compilation: WorkflowPackageCompilation,
): WorkflowPackageCompilation {
  if (compilation === null || typeof compilation !== "object") {
    throw new WorkflowPackageCompilationAuthorityError(
      "unissued-compilation",
      "Workflow Package compilation was not issued by this compiler process.",
    );
  }
  const authority = compilationAuthorityStore().get(compilation);
  if (!authority) {
    throw new WorkflowPackageCompilationAuthorityError(
      "unissued-compilation",
      "Workflow Package compilation was not issued by this compiler process.",
    );
  }

  let observedSha256: string;
  try {
    observedSha256 = stableJsonSha256(detachedCompilationSnapshot(compilation));
  } catch (error) {
    throw new WorkflowPackageCompilationAuthorityError(
      "compilation-drift",
      "Compiler-issued Workflow Package evidence is no longer stable plain JSON.",
      { cause: error },
    );
  }
  if (observedSha256 !== authority.contentSha256) {
    throw new WorkflowPackageCompilationAuthorityError(
      "compilation-drift",
      "Compiler-issued Workflow Package evidence changed after catalog compilation.",
    );
  }
  return detachedCompilationSnapshot(authority.snapshot);
}

export type WorkflowPackageCompileErrorCode =
  | "adapter-unresolved"
  | "revision-mismatch"
  | "not-executable-package"
  | "not-sovereign-package"
  | "not-api-workflow"
  | "invalid-bindings"
  | "unknown-binding"
  | "duplicate-binding"
  | "missing-binding"
  | "value-kind-mismatch"
  | "model-manifest-mismatch";

export class WorkflowPackageCompileError extends Error {
  readonly code: WorkflowPackageCompileErrorCode;

  constructor(code: WorkflowPackageCompileErrorCode, message: string) {
    super(message);
    this.name = "WorkflowPackageCompileError";
    this.code = code;
  }
}

export interface WorkflowPackageCompileOptions extends WorkflowCatalogReadOptions {
  /**
   * How an adapter slot's bound locator resolves to registered bytes. Omitted:
   * the adapter registry (lib/adapters/adapter-store.ts), read only when the
   * package declares an adapter slot.
   */
  readonly adapterResolver?: WorkflowAdapterResolver;
}

async function registryAdapterResolver(): Promise<WorkflowAdapterResolver> {
  const { readAdapter } = await import("@/lib/adapters/adapter-store");
  return (sha256) => {
    const adapter = readAdapter(sha256);
    return adapter
      ? { sha256: adapter.sha256, byteLength: adapter.byteLength, state: adapter.state, engineFamily: adapter.engineFamily }
      : null;
  };
}

/**
 * Compile one exact catalog revision by substituting only its Declared Slots.
 * This prepares evidence; it does not queue, promote, or mutate catalog state.
 *
 * A package that declares an adapter slot (the adapter-capable Lab forks)
 * compiles against a COMPOSED manifest: the catalog's rows plus one row for
 * the registered adapter its locator slot binds (lib/comfy/
 * workflow-adapter-overlay.ts). The source check leaves out that declared
 * node only; the exact check of the compiled graph is the same call as for
 * every other package.
 */
export async function compileWorkflowPackage(
  request: WorkflowPackageCompileRequest,
  catalogOptions: WorkflowPackageCompileOptions = {},
): Promise<WorkflowPackageCompilation> {
  const source = await readWorkflowCatalogSource(
    request.artifactId,
    catalogOptions,
  );
  const revisionId = `${source.manifest.id}@sha256:${source.rawSha256}`;
  if (request.expectedRevisionId !== revisionId) {
    throw new WorkflowPackageCompileError(
      "revision-mismatch",
      `Workflow Package revision mismatch: expected ${request.expectedRevisionId}, catalog resolved ${revisionId}.`,
    );
  }
  if (source.manifest.artifactRole !== "execution") {
    throw new WorkflowPackageCompileError(
      "not-executable-package",
      `Workflow Package ${source.manifest.id} is not registered as an execution artifact.`,
    );
  }
  if (source.manifest.operationalStatus !== "sovereign") {
    throw new WorkflowPackageCompileError(
      "not-sovereign-package",
      `Workflow Package ${source.manifest.id} is ${source.manifest.operationalStatus}; only sovereign revisions may compile for execution.`,
    );
  }
  if (
    source.format !== "api" ||
    source.parsed === null ||
    typeof source.parsed !== "object" ||
    Array.isArray(source.parsed)
  ) {
    throw new WorkflowPackageCompileError(
      "not-api-workflow",
      `Workflow Package ${source.manifest.id} is not an API-format workflow.`,
    );
  }

  const values = validateBindings(
    source.manifest.declaredSlots,
    request.bindings,
  );
  const slots: TemplateSlot[] = source.manifest.declaredSlots.map((slot) => ({
    name: slot.id,
    path: [...slot.path],
    expected: values.get(slot.id),
  }));
  const sourceWorkflow = source.parsed as Record<string, unknown>;
  const compilation = compileGuardedTemplate(sourceWorkflow, {
    rawSourceSha256: source.rawSha256,
    expectedRawSourceSha256: source.manifest.expectedRawSha256,
    slots,
  });
  let modelManifest: WorkflowModelDependencyManifest | undefined;
  if (source.modelManifest) {
    const adapterSlots = source.manifest.adapterSlots ?? [];
    let runManifest = source.modelManifest;
    if (adapterSlots.length > 0) {
      try {
        runManifest = composeAdapterModelManifest({
          baseManifest: source.modelManifest,
          adapterSlots,
          values,
          resolve: catalogOptions.adapterResolver ?? await registryAdapterResolver(),
        });
      } catch (error) {
        if (!(error instanceof WorkflowAdapterOverlayError)) throw error;
        throw new WorkflowPackageCompileError(
          "adapter-unresolved",
          `Workflow Package ${source.manifest.id} cannot load its adapter: ${error.message}`,
        );
      }
    }
    try {
      modelManifest = assertCompiledModelManifest(runManifest, {
        sourceWorkflow,
        workflow: compilation.workflow,
        adapterSlots,
      });
      modelManifest = snapshotWorkflowModelDependencyManifest(modelManifest);
    } catch (error) {
      throw new WorkflowPackageCompileError(
        "model-manifest-mismatch",
        `Workflow Package ${source.manifest.id} model dependency contract does not exactly match its compiled graph: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return issueWorkflowPackageCompilation({
    artifactId: source.manifest.id,
    revisionId,
    declaredArtifacts: Object.freeze(
      source.declaredArtifacts.map((artifact) => Object.freeze({ ...artifact })),
    ),
    ...(modelManifest ? { modelManifest } : {}),
    ...((source.manifest.adapterSlots ?? []).length > 0
      ? { adapterSlots: structuredClone(source.manifest.adapterSlots) as readonly WorkflowAdapterSlot[] }
      : {}),
    sourceWorkflow,
    workflow: compilation.workflow,
    receipt: compilation.receipt,
  });
}

function validateBindings(
  declaredSlots: readonly WorkflowDeclaredSlot[],
  bindings: readonly WorkflowPackageBinding[],
): Map<string, unknown> {
  if (!Array.isArray(bindings)) {
    throw new WorkflowPackageCompileError(
      "invalid-bindings",
      "Workflow Package bindings must be an array.",
    );
  }
  const declared = new Map(declaredSlots.map((slot) => [slot.id, slot]));
  const values = new Map<string, unknown>();

  for (const binding of bindings) {
    if (
      !binding ||
      typeof binding !== "object" ||
      Array.isArray(binding) ||
      typeof binding.slotId !== "string" ||
      binding.slotId.length === 0 ||
      !("value" in binding)
    ) {
      throw new WorkflowPackageCompileError(
        "invalid-bindings",
        "Every Workflow Package binding needs a slotId and value.",
      );
    }
    const slot = declared.get(binding.slotId);
    if (!slot) {
      throw new WorkflowPackageCompileError(
        "unknown-binding",
        `Unknown Declared Slot binding ${JSON.stringify(binding.slotId)}.`,
      );
    }
    if (values.has(binding.slotId)) {
      throw new WorkflowPackageCompileError(
        "duplicate-binding",
        `Declared Slot ${JSON.stringify(binding.slotId)} was bound more than once.`,
      );
    }
    const value = binding.value;
    assertValueKind(slot, value);
    values.set(binding.slotId, value);
  }

  const missing = declaredSlots
    .filter((slot) => !values.has(slot.id))
    .map((slot) => slot.id);
  if (missing.length > 0) {
    throw new WorkflowPackageCompileError(
      "missing-binding",
      `Missing Declared Slot bindings: ${missing.join(", ")}.`,
    );
  }
  return values;
}

function assertValueKind(slot: WorkflowDeclaredSlot, value: unknown): void {
  let valid: boolean;
  switch (slot.valueKind) {
    case "text":
      valid = typeof value === "string";
      break;
    case "integer":
      valid = Number.isSafeInteger(value);
      break;
    case "number":
      valid = typeof value === "number" && Number.isFinite(value);
      break;
    case "boolean":
      valid = typeof value === "boolean";
      break;
  }
  if (!valid) {
    throw new WorkflowPackageCompileError(
      "value-kind-mismatch",
      `Declared Slot ${JSON.stringify(slot.id)} requires ${slot.valueKind}.`,
    );
  }
}
