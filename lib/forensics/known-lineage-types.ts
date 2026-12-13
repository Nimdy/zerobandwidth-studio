/** F13.1 inert supplied declarations, separate from measured custody identity. */
import type { ArtifactRef, ForensicAuditEvent } from "./contracts";

export const KNOWN_LINEAGE_SCHEMA = "forensic-known-transformation/v1" as const;
export const KNOWN_LINEAGE_MANIFEST_SCHEMA = "forensic-known-transformation-manifest/v1" as const;
export const KNOWN_LINEAGE_LIMITS = Object.freeze({ maxDeclarations: 128, maxContextEvents: 64, maxManifestBytes: 16384, maxJsonDepth: 8,
  maxDeclarationCharacters: 8000, maxRequestBytes: 32768, maxOperationName: 120, maxTool: 200,
  maxToolVersion: 100, maxDescription: 1000, maxDocumentation: 1500, maxNote: 1500 });
export const KNOWN_LINEAGE_INFERENCES = Object.freeze({ sharedOrigin: "UNKNOWN", transformationExecuted: "UNKNOWN", authenticity: "UNKNOWN" } as const);
export interface KnownLineageEndpoint { readonly evidenceId: string; readonly artifact: ArtifactRef }
export interface KnownLineageOperation { readonly name: string; readonly tool: string | null; readonly toolVersion: string | null; readonly description: string }
export interface KnownLineageManifest { readonly schema: typeof KNOWN_LINEAGE_MANIFEST_SCHEMA;
  readonly source: { readonly sha256: string; readonly byteLength: number };
  readonly target: { readonly sha256: string; readonly byteLength: number };
  readonly operation: KnownLineageOperation; readonly documentation: string }
export interface KnownLineageInput { readonly source: KnownLineageEndpoint; readonly target: KnownLineageEndpoint;
  readonly operation: KnownLineageOperation | null; readonly manifest: KnownLineageEndpoint | null;
  readonly note: string; readonly supersedes: string | null }
export type KnownLineageSupport = "UNKNOWN" | "ANALYST_DECLARATION" | "DOCUMENTED_DECLARATION";
export type KnownLineageByteIdentity = "SAME_SHA256_AND_LENGTH" | "DIFFERENT_SHA256_OR_LENGTH";
export interface KnownLineageDeclaration {
  readonly schema: typeof KNOWN_LINEAGE_SCHEMA; readonly caseId: string;
  readonly source: KnownLineageEndpoint; readonly target: KnownLineageEndpoint;
  readonly operation: KnownLineageOperation | null;
  readonly manifest: { readonly endpoint: KnownLineageEndpoint; readonly material: KnownLineageManifest } | null;
  readonly support: KnownLineageSupport; readonly byteIdentity: KnownLineageByteIdentity;
  readonly inferences: typeof KNOWN_LINEAGE_INFERENCES; readonly note: string; readonly supersedes: string | null;
}
export interface KnownLineageView { readonly event: ForensicAuditEvent; readonly declaration: KnownLineageDeclaration;
  readonly eventSha256: string; readonly status: "CURRENT" | "SUPERSEDED"; readonly supersededBy: readonly string[];
  readonly verification: "METADATA_ONLY" | "SELECTED_ARTIFACTS_REVERIFIED" }
