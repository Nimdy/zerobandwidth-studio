/** The custody identity of an artifact the investigator has just created, taken only from the sealed
 * server-side record in that creation's own response. Nothing here hashes bytes in the browser, reuses an
 * earlier selection or substitutes a receipt, report or print digest for the archive digest. When the
 * response does not carry a well-formed identity for that exact artifact, the identity is UNAVAILABLE, so
 * no stale or partial value is ever offered for retention. */

export type CreatedArtifactKind = "case-report" | "investigator-report" | "receipt-export";

export interface CreatedArtifactIdentity {
  readonly status: "available";
  readonly kind: CreatedArtifactKind;
  /** The export id of the archive that was created. */
  readonly exportId: string;
  /** SHA-256 of the exact archive bytes, as sealed in the export record. */
  readonly sha256: string;
  readonly byteLength: number;
  readonly includeOriginals: boolean;
  readonly downloadUrl: string;
  /** The receipt a receipt export packages, when the artifact is one. */
  readonly receiptId?: string;
}

export interface UnavailableArtifactIdentity {
  readonly status: "unavailable";
  readonly kind: CreatedArtifactKind;
  readonly reason: string;
}

export type ArtifactCreation = CreatedArtifactIdentity | UnavailableArtifactIdentity;

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const SHA256 = /^[a-f0-9]{64}$/;

export const ARTIFACT_KIND_LABEL: Readonly<Record<CreatedArtifactKind, string>> = Object.freeze({
  "case-report": "Case report evidence package",
  "investigator-report": "Investigator report archive",
  "receipt-export": "Receipt evidence bundle",
});

interface CreationResponse {
  readonly exportId?: unknown;
  readonly record?: { readonly id?: unknown; readonly sha256?: unknown; readonly byteLength?: unknown; readonly includeOriginals?: unknown; readonly receiptId?: unknown } | null;
}

/** Builds the identity of one creation response. The export id, the record id, the archive SHA-256, its byte
 * length and its originals setting must all be present and consistent; otherwise the identity is unavailable. */
export function createdArtifactIdentity(kind: CreatedArtifactKind, response: CreationResponse | null | undefined, options: { readonly receiptId?: string } = {}): ArtifactCreation {
  const record = response?.record ?? null, exportId = response?.exportId;
  const unavailable = (reason: string): UnavailableArtifactIdentity => ({ status: "unavailable", kind, reason });
  if (!record || typeof exportId !== "string" || !UUID.test(exportId) || record.id !== exportId) return unavailable("The server response does not identify the exact archive that was created.");
  if (typeof record.sha256 !== "string" || !SHA256.test(record.sha256)) return unavailable("The server response carries no SHA-256 for the archive that was created.");
  if (typeof record.byteLength !== "number" || !Number.isSafeInteger(record.byteLength) || record.byteLength <= 0 || typeof record.includeOriginals !== "boolean") {
    return unavailable("The server response does not state the archive's size and originals setting.");
  }
  // A receipt bundle's packaged receipt is part of its custody identity: the sealed record must name it, and it must
  // be exactly the receipt that was requested. The value shown is the record's own, never the caller's.
  let receiptId: string | undefined;
  if (kind === "receipt-export") {
    if (typeof options.receiptId !== "string" || !UUID.test(options.receiptId)) return unavailable("No exact receipt was named for this bundle.");
    if (typeof record.receiptId !== "string" || !UUID.test(record.receiptId)) return unavailable("The server response does not name the receipt this bundle packages.");
    if (record.receiptId !== options.receiptId) return unavailable("The created bundle packages a different receipt than the one requested.");
    receiptId = record.receiptId;
  }
  return {
    status: "available", kind, exportId, sha256: record.sha256, byteLength: record.byteLength, includeOriginals: record.includeOriginals,
    downloadUrl: `/api/forensics/exports/${exportId}`, ...(receiptId ? { receiptId } : {}),
  };
}
