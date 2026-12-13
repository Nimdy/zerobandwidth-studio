/**
 * Browser-safe readers for the Studio artifact picker (P11-T02): GET /api/riemann/inputs/studio answers, and the exact
 * resolve body the "Use as input" press sends. Pure; every malformed value is dropped, never guessed.
 */
import { RIEMANN_API_VERSION, isSha256 } from "@/lib/riemann/contracts";
import { STUDIO_SOURCE_KINDS, parseStudioSource, type StudioSourceKind } from "@/lib/riemann/integrations/studio-ref";

export interface StudioProjectOption { readonly projectId: string; readonly name: string; readonly shotCount: number }
export interface StudioSourceOption {
  readonly source: string;
  readonly kind: StudioSourceKind;
  readonly kindLabel: string;
  readonly label: string;
  readonly fileName: string;
  readonly byteLength: string | null;
  readonly available: boolean;
  readonly reason: string | null;
}
export interface StudioSourceDetail {
  readonly source: string;
  readonly kind: StudioSourceKind;
  readonly kindLabel: string;
  readonly owner: string;
  readonly label: string;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly shotLabel: string | null;
  readonly runId: string | null;
  readonly fileName: string;
  readonly mediaType: string;
  readonly sha256: string;
  readonly byteLength: string;
  readonly resolvedArtifactId: string | null;
}
export interface StudioExcludedKind { readonly kind: string; readonly reason: string }

const record = (value: unknown): Record<string, unknown> | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null);
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const count = (value: unknown): string | null => (typeof value === "string" && /^(0|[1-9][0-9]{0,19})$/.test(value) ? value : null);
const kindOf = (value: unknown): StudioSourceKind | null => ((STUDIO_SOURCE_KINDS as readonly unknown[]).includes(value) ? (value as StudioSourceKind) : null);

export function parseStudioProjects(body: unknown): StudioProjectOption[] {
  const list = record(body)?.projects;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    const r = record(item);
    const projectId = text(r?.projectId);
    if (!r || !projectId) return [];
    return [{ projectId, name: text(r.name) ?? projectId, shotCount: typeof r.shotCount === "number" && Number.isSafeInteger(r.shotCount) ? r.shotCount : 0 }];
  });
}

export function parseStudioSources(body: unknown): StudioSourceOption[] {
  const list = record(body)?.sources;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    const r = record(item);
    const kind = kindOf(r?.kind);
    const source = text(r?.source);
    if (!r || !kind || !source || parseStudioSource(source)?.kind !== kind) return [];
    return [{
      source, kind, kindLabel: text(r.kindLabel) ?? kind, label: text(r.label) ?? source, fileName: text(r.fileName) ?? "",
      byteLength: count(r.byteLength), available: r.available === true, reason: text(r.reason),
    }];
  });
}

export function parseStudioExcluded(body: unknown): StudioExcludedKind[] {
  const list = record(body)?.excluded;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    const r = record(item);
    const kind = text(r?.kind);
    const reason = text(r?.reason);
    return kind && reason ? [{ kind, reason }] : [];
  });
}

export function parseStudioDetail(body: unknown): StudioSourceDetail | null {
  const r = record(record(body)?.source);
  const kind = kindOf(r?.kind);
  const source = text(r?.source);
  const sha256 = r?.sha256;
  const byteLength = count(r?.byteLength);
  if (!r || !kind || !source || parseStudioSource(source)?.kind !== kind || !isSha256(sha256) || byteLength === null) return null;
  return {
    source, kind, kindLabel: text(r.kindLabel) ?? kind, owner: text(r.owner) ?? "Studio", label: text(r.label) ?? source,
    projectId: text(r.projectId), projectName: text(r.projectName), shotLabel: text(r.shotLabel), runId: text(r.runId),
    fileName: text(r.fileName) ?? "", mediaType: text(r.mediaType) ?? "application/octet-stream", sha256, byteLength,
    resolvedArtifactId: text(r.resolvedArtifactId),
  };
}

/** Exactly the body "Use as input" sends: the source and the digest just read, nothing else. */
export function buildStudioResolveRequest(detail: Pick<StudioSourceDetail, "source" | "sha256">): { apiVersion: string; owner: "studio"; source: string; expectedSha256: string } {
  return { apiVersion: RIEMANN_API_VERSION, owner: "studio", source: detail.source, expectedSha256: detail.sha256 };
}

/** The Studio copy a Riemann artifact's provenance records, for linking a finished export back to its source. */
export function studioCopyView(provenance: Readonly<Record<string, unknown>> | null | undefined): { source: string; projectId: string | null; sourceSha256: string; fileName: string | null } | null {
  if (!provenance || provenance.schema !== "riemann-studio-artifact-copy/v1") return null;
  const source = text(provenance.source);
  const sourceSha256 = provenance.sourceSha256;
  if (!source || !parseStudioSource(source) || !isSha256(sourceSha256)) return null;
  return { source, projectId: text(provenance.projectId), sourceSha256, fileName: text(provenance.fileName) };
}
