/**
 * Riemann Lab ⇄ Forensics view models (P12): pure, browser-safe readings of the EXISTING Forensics listing the
 * Forensics UI uses (GET /api/forensics/cases, then GET /api/forensics/cases/[id] and its export-created audit through
 * `recordedExports`), the resolve request, and the three separate rows a wrapped-export restore records. Nothing here
 * fetches. There is no Forensics route that lists every export, so a case is chosen first; every export a case's audit
 * records was written in the same transaction as its immutable record, so each listed one is finalized.
 *
 * Held here because each is a way the page could mislead:
 *  - the envelope row never stands in for validity: the verdict is "valid" only when the parent equality AND the
 *    original verifier passed, and the original verifier's own limitation sentence is shown verbatim;
 *  - an absent, failed or unrun check reads as such, never as a pass;
 *  - a resolve sends an export ID and the digest the case recorded, never a path.
 */

import { RIEMANN_API_VERSION, isSha256, isUuid } from "@/lib/riemann/contracts";
import { recordedExports } from "@/lib/forensics/investigation-map";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
import type { StatusTone } from "@/lib/riemann/ui/view-model";

export interface ForensicCaseOption { readonly caseId: string; readonly title: string; readonly status: string | null }

export function parseForensicCases(body: unknown): ForensicCaseOption[] {
  const items = body && typeof body === "object" ? (body as { cases?: unknown }).cases : null;
  if (!Array.isArray(items)) return [];
  return items.flatMap((item): ForensicCaseOption[] => {
    const r = item && typeof item === "object" ? (item as Record<string, unknown>) : null;
    if (!r || !isUuid(r.id)) return [];
    return [{ caseId: r.id, title: typeof r.title === "string" && r.title.trim() ? r.title : "Untitled case", status: typeof r.status === "string" ? r.status : null }];
  });
}

export interface ForensicExportOption {
  readonly exportId: string;
  readonly sha256: string;
  /** "forensic-export/v1" when the audit names no schema (a receipt export), otherwise the report schema it names. */
  readonly kind: string;
  readonly receiptId: string | null;
  readonly byteLength: string | null;
  readonly includeOriginals: boolean | null;
  readonly at: string | null;
}

/** The finalized exports a case detail's audit records, newest first. */
export function forensicExportsOf(detail: unknown): ForensicExportOption[] {
  if (!detail || typeof detail !== "object" || !Array.isArray((detail as { audit?: unknown }).audit)) return [];
  const audit = (detail as { audit: { id?: unknown; kind?: unknown; subjectId?: unknown; at?: unknown; details?: Record<string, unknown> }[] }).audit;
  const rows = recordedExports(detail as ForensicCaseView);
  return rows.flatMap((row): ForensicExportOption[] => {
    if (!isUuid(row.exportId) || !isSha256(row.sha256)) return [];
    const event = audit.find((e) => e && e.kind === "export-created" && e.subjectId === row.exportId);
    const details = event?.details ?? {};
    const bytes = details.byteLength;
    return [{
      exportId: row.exportId, sha256: row.sha256, kind: row.schema ?? "forensic-export/v1", receiptId: row.receiptId,
      byteLength: Number.isSafeInteger(bytes) && (bytes as number) >= 0 ? String(bytes) : null,
      includeOriginals: typeof details.includeOriginals === "boolean" ? details.includeOriginals : null,
      at: typeof event?.at === "string" ? event.at : null,
    }];
  }).sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
}

export interface ResolveRequest { readonly apiVersion: typeof RIEMANN_API_VERSION; readonly owner: "forensics"; readonly exportId: string; readonly expectedSha256: string }

export function buildResolveRequest(row: Pick<ForensicExportOption, "exportId" | "sha256">): ResolveRequest {
  return { apiVersion: RIEMANN_API_VERSION, owner: "forensics", exportId: row.exportId, expectedSha256: row.sha256 };
}

export interface ForensicVerificationRow {
  readonly id: "envelopeAuthentication" | "parentHashEquality" | "originalVerifier";
  readonly title: string;
  readonly label: string;
  readonly tone: StatusTone;
  readonly detail: string;
}

export interface ForensicRestoreView {
  readonly rows: ForensicVerificationRow[];
  readonly valid: boolean;
  readonly verdict: string;
  /** The original verifier's own limitation sentence, verbatim, or null when it reported none. */
  readonly verifierLimitations: string | null;
  readonly exportId: string | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
function stateOf(value: unknown): string {
  const r = record(value);
  return r && typeof r.state === "string" ? r.state : "not_run";
}
const LABEL: Record<string, { label: string; tone: StatusTone }> = {
  passed: { label: "Passed", tone: "good" },
  failed: { label: "Failed", tone: "bad" },
  not_applicable: { label: "Not applicable", tone: "neutral" },
  not_run: { label: "Not run", tone: "neutral" },
  unavailable: { label: "Unavailable", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};
const label = (state: string) => LABEL[state] ?? { label: "Not reported", tone: "neutral" as StatusTone };

/** The three separate results a restore of a wrapped Forensics export recorded, or null for any other run. */
export function forensicRestoreView(run: { forensicRestore?: unknown } | null): ForensicRestoreView | null {
  const f = record(run?.forensicRestore);
  if (!f || f.schema !== "riemann-forensic-restore-verification/v1") return null;
  const envelope = stateOf(f.envelopeAuthentication);
  const parent = record(f.parentHashEquality);
  const parentState = stateOf(parent);
  const verifier = record(f.originalVerifier);
  const verifierState = stateOf(verifier);
  const limits = verifier && typeof verifier.limitations === "string" ? verifier.limitations : null;
  const error = verifier && typeof verifier.error === "string" ? verifier.error : null;
  const report = record(verifier?.report);
  const valid = f.bundleValid === true && parentState === "passed" && verifierState === "passed";
  const rows: ForensicVerificationRow[] = [
    {
      id: "envelopeAuthentication", title: "Envelope authentication", ...label(envelope),
      detail: envelope === "not_applicable" ? "The container was not encrypted." : "Shows only that the ciphertext was not altered for the chosen identity. It never marks the bundle valid on its own.",
    },
    {
      id: "parentHashEquality", title: "Byte-exact parent export", ...label(parentState),
      detail: parentState === "passed" ? `The restored bytes equal the parent export's recorded archive SHA-256 ${String(parent?.expectedSha256 ?? "")}.`
        : parentState === "failed" ? `Expected ${String(parent?.expectedSha256 ?? "unknown")}, restored ${String(parent?.observedSha256 ?? "unknown")}.`
          : "Not compared: the restore stopped before the restored bytes existed.",
    },
    {
      id: "originalVerifier", title: "Original Forensics verifier", ...label(verifierState),
      detail: verifierState === "passed"
        ? `scripts/verify-forensic-bundle.py verified the bundle${typeof report?.filesVerified === "number" ? ` (${report.filesVerified} files)` : ""}${Array.isArray(report?.originalsOmitted) && report.originalsOmitted.length ? `; ${report.originalsOmitted.length} original(s) omitted by the source export and not rehashable offline` : ""}.`
        : verifierState === "failed" ? `The verifier rejected the bundle: ${error ?? "no reason recorded"}`
          : verifierState === "unavailable" ? `The verifier could not run: ${error ?? "no reason recorded"}`
            : verifierState === "cancelled" ? "Cancelled while the verifier ran." : "Not run: an earlier check did not pass.",
    },
  ];
  return {
    rows, valid, verifierLimitations: limits,
    verdict: valid ? "Valid as the original Forensics verifier defines it, and byte-identical to its parent export." : "Not valid: nothing was published as a verified bundle.",
    exportId: typeof record(f.parent)?.exportId === "string" ? (record(f.parent)!.exportId as string) : null,
  };
}

export interface ForensicLineageView { readonly exportId: string | null; readonly archiveSha256: string | null; readonly includeOriginals: boolean | null; readonly statement: string }

/** The lineage a pack of a Forensics export recorded, or null. */
export function forensicLineageView(run: { forensicWrapper?: unknown } | null): ForensicLineageView | null {
  const w = record(run?.forensicWrapper);
  if (!w || w.schema !== "riemann-forensic-wrapper/v1") return null;
  const parent = record(w.parent);
  return {
    exportId: typeof parent?.exportId === "string" ? parent.exportId : null,
    archiveSha256: typeof parent?.archiveSha256 === "string" ? parent.archiveSha256 : null,
    includeOriginals: typeof parent?.includeOriginals === "boolean" ? parent.includeOriginals : null,
    statement: typeof w.statement === "string" ? w.statement : "",
  };
}
