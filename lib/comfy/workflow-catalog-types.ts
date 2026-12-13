export type WorkflowProvenanceClass = "canonical" | "fork" | "reference";

export type WorkflowArtifactFormat = "api" | "ui" | "wrapper" | "invalid";

export type WorkflowOperationalStatus =
  | "sovereign"
  | "unverified"
  | "quarantined"
  | "retired";

export type WorkflowArtifactRole =
  | "execution"
  | "visual-editor"
  | "training-wrapper"
  | "supporting-evidence";

export type WorkflowSlotValueKind = "text" | "integer" | "number" | "boolean";

export type WorkflowDeclaredArtifactDirection = "input" | "output";

export type WorkflowDeclaredArtifactCardinality = "one" | "many";

/** Immutable package-level contract for one input or output artifact role. */
export interface WorkflowDeclaredArtifact {
  readonly id: string;
  readonly direction: WorkflowDeclaredArtifactDirection;
  readonly mediaKind: string;
  readonly cardinality: WorkflowDeclaredArtifactCardinality;
  /**
   * Exact text Declared Slot whose compiled ComfyUI input selector consumes
   * these bytes. Required for current input declarations; omitted only when
   * reading historical receipts created before structural input binding.
   */
  readonly slotId?: string;
  readonly description: string;
}

export type WorkflowProvenanceVerification =
  | "repository-pinned"
  | "upstream-exact"
  | "local-only"
  | "unregistered";

/** Auditable source claim, kept separate from canonical/fork/reference class. */
export interface WorkflowSourceProvenance {
  readonly label: string;
  readonly verification: WorkflowProvenanceVerification;
  readonly upstreamUrl: string | null;
  readonly upstreamRevision: string | null;
}

/** A graph value the cockpit is explicitly permitted to substitute. */
export interface WorkflowDeclaredSlot {
  /** Stable machine name used in generation receipts. */
  readonly id: string;
  /** User-facing control label. */
  readonly label: string;
  /** Exact path in the pinned API-format artifact revision. */
  readonly path: readonly (string | number)[];
  readonly valueKind: WorkflowSlotValueKind;
  readonly description: string;
}

export const WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION = 1 as const;

/** One exact API-graph input that names a content-addressed model artifact. */
export interface WorkflowModelDependencyUse {
  readonly nodeId: string;
  readonly classType: string;
  readonly input: string;
}

/** One exact file under ComfyUI's configured models directory. */
export interface WorkflowModelDependencyArtifact {
  readonly role: string;
  /** POSIX path relative to the configured ComfyUI models directory. */
  readonly locator: string;
  readonly byteLength: number;
  readonly sha256: string;
  readonly uses: readonly WorkflowModelDependencyUse[];
}

/**
 * Content-addressed dependencies owned by one catalog revision. This proves
 * which local bytes a package requires; it does not prove what an external
 * ComfyUI process ultimately consumed.
 */
export interface WorkflowModelDependencyManifest {
  readonly version: typeof WORKFLOW_MODEL_DEPENDENCY_MANIFEST_VERSION;
  readonly artifacts: readonly WorkflowModelDependencyArtifact[];
  /** SHA-256 of the stable JSON `{ version, artifacts }` content. */
  readonly manifestSha256: string;
}

/**
 * ONE ADAPTER A PACKAGE CAN LOAD (2026-09-28, #181 Phase 3): a declared
 * `LoraLoaderModelOnly` whose `lora_name` a Run binds to a REGISTERED adapter
 * (lib/adapters/). The catalog manifest does not pin the adapter's bytes (a
 * package is not re-hashed per trained weight); compile resolves the bound
 * locator in the adapter registry and appends exactly one row for it at this
 * node to the Run's model manifest, and the unchanged exact graph check then
 * runs on that composed manifest (lib/comfy/workflow-adapter-overlay.ts). The
 * catalog's check of the SOURCE graph skips this node and only this node.
 */
export interface WorkflowAdapterSlot {
  /** The model-manifest role of the composed row. */
  readonly role: string;
  readonly nodeId: string;
  readonly classType: "LoraLoaderModelOnly";
  readonly input: "lora_name";
  /** The text Declared Slot at [nodeId, "inputs", "lora_name"]. */
  readonly locatorSlotId: string;
  /** The number Declared Slot at [nodeId, "inputs", "strength_model"]. */
  readonly strengthSlotId: string;
  /** The adapter registry family a bound adapter must belong to. */
  readonly engineFamily: string;
}

/** Catalog registration for one immutable raw-byte revision. */
export interface WorkflowCatalogManifestEntry {
  /** Stable catalog/lineage id; combine with expectedRawSha256 for revision identity. */
  readonly id: string;
  readonly displayName: string;
  /** POSIX path relative to the templates directory. */
  readonly relativePath: string;
  readonly expectedRawSha256: string;
  readonly provenanceClass: WorkflowProvenanceClass;
  readonly format: Exclude<WorkflowArtifactFormat, "invalid">;
  readonly operationalStatus: WorkflowOperationalStatus;
  readonly artifactRole: WorkflowArtifactRole;
  readonly declaredSlots: readonly WorkflowDeclaredSlot[];
  readonly declaredArtifacts: readonly WorkflowDeclaredArtifact[];
  /** Omitted when this catalog revision has no byte-bound model contract. */
  readonly modelManifest?: WorkflowModelDependencyManifest;
  /** Omitted when the package loads no registered adapter (every package but the adapter-capable Lab forks). */
  readonly adapterSlots?: readonly WorkflowAdapterSlot[];
  readonly sourceProvenance: WorkflowSourceProvenance;
  /** Curated POSIX path in the ComfyUI workflow library; null means catalog-only. */
  readonly publicationTarget: string | null;
}

export type WorkflowCatalogIssueCode =
  | "duplicate-manifest-id"
  | "duplicate-manifest-path"
  | "duplicate-manifest-publication-target"
  | "invalid-manifest-entry"
  | "missing-registered-artifact"
  | "unregistered-artifact"
  | "unreadable-artifact"
  | "invalid-json"
  | "format-mismatch"
  | "raw-sha256-mismatch"
  | "declared-slot-invalid"
  | "model-manifest-invalid"
  | "path-escape";

export interface WorkflowCatalogIssue {
  readonly code: WorkflowCatalogIssueCode;
  readonly message: string;
  readonly artifactId: string | null;
  readonly relativePath: string;
}

/** Read-only metadata for a discovered artifact. No graph body is included. */
export interface WorkflowCatalogArtifact {
  /** Stable catalog/lineage id. It is not sufficient to identify a revision. */
  readonly id: string;
  /** Content-addressed identity used by receipts: catalog id + full raw SHA-256. */
  readonly revisionId: string | null;
  readonly displayName: string;
  readonly relativePath: string;
  readonly registered: boolean;
  readonly provenanceClass: WorkflowProvenanceClass;
  /** Observed format. A broken or unknown artifact is reported as invalid. */
  readonly format: WorkflowArtifactFormat;
  readonly operationalStatus: WorkflowOperationalStatus;
  readonly artifactRole: WorkflowArtifactRole;
  readonly expectedRawSha256: string | null;
  readonly rawSha256: string | null;
  readonly structuralSha256: string | null;
  readonly revisionVerified: boolean;
  readonly byteLength: number | null;
  readonly nodeCount: number | null;
  readonly updatedAt: string | null;
  readonly declaredSlots: readonly WorkflowDeclaredSlot[];
  readonly declaredArtifacts: readonly WorkflowDeclaredArtifact[];
  readonly modelManifest?: WorkflowModelDependencyManifest;
  readonly adapterSlots?: readonly WorkflowAdapterSlot[];
  readonly sourceProvenance: WorkflowSourceProvenance;
  readonly publicationTarget: string | null;
}

export type WorkflowPublicationState =
  | "exact"
  | "drifted"
  | "missing"
  | "source-invalid"
  | "library-unavailable"
  | "unsafe-target";

export interface WorkflowPublicationStatus {
  readonly artifactId: string;
  readonly revisionId: string | null;
  readonly targetRelativePath: string;
  readonly state: WorkflowPublicationState;
  readonly expectedRawSha256: string | null;
  readonly observedRawSha256: string | null;
  readonly checkedAt: string;
  readonly message: string;
}

export type WorkflowPublicationOutcome = "published" | "already-exact";

export interface WorkflowPublicationResult {
  readonly outcome: WorkflowPublicationOutcome;
  readonly publication: WorkflowPublicationStatus;
}

export interface WorkflowPublicationSnapshot {
  readonly checkedAt: string;
  readonly libraryAvailable: boolean;
  readonly items: readonly WorkflowPublicationStatus[];
  readonly byState: Readonly<Record<WorkflowPublicationState, number>>;
}

export interface WorkflowCatalogSummary {
  readonly total: number;
  readonly registered: number;
  readonly unregistered: number;
  readonly byFormat: Readonly<Record<WorkflowArtifactFormat, number>>;
  readonly byProvenanceClass: Readonly<Record<WorkflowProvenanceClass, number>>;
  readonly byOperationalStatus: Readonly<Record<WorkflowOperationalStatus, number>>;
  readonly byArtifactRole: Readonly<Record<WorkflowArtifactRole, number>>;
}

export interface WorkflowCatalogSnapshot {
  readonly templatesRoot: string;
  readonly artifacts: readonly WorkflowCatalogArtifact[];
  readonly issues: readonly WorkflowCatalogIssue[];
  readonly summary: WorkflowCatalogSummary;
}

/** Exact source returned only after manifest path, format, and hash validation. */
export interface WorkflowCatalogSource {
  readonly manifest: WorkflowCatalogManifestEntry;
  /** Frozen clone of the package artifact contract for safe downstream use. */
  readonly declaredArtifacts: readonly WorkflowDeclaredArtifact[];
  /** Frozen clone present only for revisions with exact model dependencies. */
  readonly modelManifest?: WorkflowModelDependencyManifest;
  readonly rawBytes: Uint8Array;
  readonly rawText: string;
  readonly parsed: unknown;
  readonly rawSha256: string;
  readonly structuralSha256: string;
  readonly format: Exclude<WorkflowArtifactFormat, "invalid">;
  readonly nodeCount: number;
}

/** Serializable read model returned by the Workflow Catalog list route. */
export interface WorkflowCatalogListResponse {
  readonly artifacts: readonly WorkflowCatalogArtifact[];
  readonly issues: readonly WorkflowCatalogIssue[];
  readonly summary: WorkflowCatalogSummary;
  readonly publications: WorkflowPublicationSnapshot;
}

/** Serializable read model for one artifact. Exact bytes use the source route. */
export interface WorkflowCatalogDetailResponse {
  readonly artifact: WorkflowCatalogArtifact;
  readonly issues: readonly WorkflowCatalogIssue[];
  readonly sourceAvailable: boolean;
  /** Derived only for API-format artifacts; never presented as a Visual canvas. */
  readonly graph: FlowGraph | null;
  readonly models: readonly ModelRef[];
  readonly publication: WorkflowPublicationStatus | null;
}
import type { FlowGraph, ModelRef } from "./graph";
