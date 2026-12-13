import { RESOLVE_FIELDS, resolveForensicExportInput } from "@/lib/riemann/integrations/forensics-server";
import { STUDIO_RESOLVE_FIELDS, resolveStudioInput } from "@/lib/riemann/integrations/studio-server";
import { RiemannContractError } from "@/lib/riemann/contracts";
import { readRiemannJson, requireIdempotencyKey, riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

const FIELDS = [...new Set([...RESOLVE_FIELDS, ...STUDIO_RESOLVE_FIELDS])];

/**
 * Resolve one existing artifact into a Riemann input through its current owner, with an Idempotency-Key header.
 * Never accepts a path.
 *
 * FORENSICS: JSON `{apiVersion, owner: "forensics", exportId, expectedSha256}`. Only a FINALIZED Forensics export
 * resolves (its immutable record exists; an export still being written or a missing one is 404 `not_finalized`); its
 * recorded archive SHA-256 must equal expectedSha256 (409 `recorded_digest_mismatch`) and its bytes, read through the
 * Forensics owner's verified stream, must hash to it (409 `export_bytes_unverifiable`); past the 4 GiB input bound is
 * 413. 200 `{artifact: {artifactId, sha256, byteLength, kind: "forensic-export", owner: "forensics"}, source:
 * {owner, exportId, caseId, receiptId, archiveSha256, byteLength, includeOriginals, exportCreatedAt, finalized},
 * registered}`. Writes one append-only reference record (and its provenance) the first time; copies, moves and
 * changes nothing of the export. The same export resolves to the same reference every time.
 *
 * STUDIO (P11): JSON `{apiVersion, owner: "studio", source, expectedSha256}`, where source names a supported Studio
 * artifact by its Studio identity: `studio:shot-still:<projectId>:<shotId>`, `studio:shot-clip:…`,
 * `studio:shot-take:<projectId>:<shotId>:<runId>`, `studio:project-master:<projectId>`,
 * `studio:project-song:<projectId>` or `studio:run-receipt:<runId>`. GET /api/riemann/inputs/studio describes one and
 * gives its SHA-256. The bytes are read through the owner's record, read-only, and COPIED into the Riemann store; they
 * must hash to expectedSha256 (409 `digest_mismatch`) and the original must be the same unmodified object after the
 * read (409 `changed_while_read`). An excluded kind is 422 FORMAT_UNSUPPORTED `kind_excluded` with its reason; a missing record is 404 naming it; a
 * Riemann store overlapping Studio media is 503 `riemann_store_overlaps_studio_media`. 200 `{artifact: {…, kind:
 * "opaque-source", owner: "studio"}, source: {source, kind, label, projectId, shotId, runId, fileName, mediaType,
 * sha256, byteLength, copied: true}, registered}`. Nothing in the project changes; the same source with the same bytes
 * resolves to the same artifact.
 */
export async function POST(request: Request) {
  try {
    const key = requireIdempotencyKey(request);
    const body = await readRiemannJson(request, FIELDS);
    if (body.owner === "studio") {
      const result = await resolveStudioInput(body, key);
      return riemannJson({ artifact: result.artifact, source: result.source, registered: result.registered });
    }
    if (body.owner === "forensics" && body.source !== undefined) {
      throw new RiemannContractError("SPEC_INVALID", "source belongs to owner studio; a Forensics export is named by exportId.", { reason: "field_not_for_owner" });
    }
    const result = await resolveForensicExportInput(body, key);
    return riemannJson({ artifact: result.artifact, source: result.source, registered: result.registered });
  } catch (error) { return riemannErrorResponse(error); }
}
